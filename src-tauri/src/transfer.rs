//! CSV import (Chrome, Firefox, Bitwarden) and plain-text CSV export. No file access here.
//!
//! The buffers given and returned are wiped by their owners; the small internal ones of the `csv`
//! crate are not (best effort, like the JSON of the vault).

use crate::dto::SessionError;
use crate::vault::{Entry, EntryKind, SecretText};
use csv::StringRecord;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use zeroize::Zeroizing;

pub const MAX_FILE_BYTES: u64 = 20 * 1024 * 1024;
pub const MAX_ROWS: usize = 20_000;

/// Program that wrote the file, guessed from its columns.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum CsvSource {
    Chrome,
    Firefox,
    Bitwarden,
}

/// Content of a CSV file, not in the vault yet.
#[derive(Debug)]
pub struct ParsedCsv {
    pub source: CsvSource,
    pub entries: Vec<Entry>,
    /// Line numbers (from 1, header included) that could not be read.
    pub rejected: Vec<u64>,
}

/// Columns written by [`export_csv`], those of Bitwarden: other programs read them too.
const EXPORT_COLUMNS: [&str; 11] = [
    "folder",
    "favorite",
    "type",
    "name",
    "notes",
    "fields",
    "reprompt",
    "login_uri",
    "login_username",
    "login_password",
    "login_totp",
];

/// Position of each useful column. `None`: absent from this file.
struct Columns(HashMap<String, usize>);

impl Columns {
    fn read(header: &StringRecord) -> Self {
        let mut map = HashMap::new();
        for (i, name) in header.iter().enumerate() {
            map.entry(name.trim().to_ascii_lowercase()).or_insert(i);
        }
        Self(map)
    }

    fn has(&self, names: &[&str]) -> bool {
        names.iter().all(|name| self.0.contains_key(*name))
    }

    fn source(&self) -> Option<CsvSource> {
        if self.has(&[
            "type",
            "name",
            "login_uri",
            "login_username",
            "login_password",
        ]) {
            Some(CsvSource::Bitwarden)
        } else if !self.has(&["url", "username", "password"]) {
            None
        } else if self.has(&["guid"]) || self.has(&["httprealm"]) {
            Some(CsvSource::Firefox)
        } else if self.has(&["name"]) {
            Some(CsvSource::Chrome)
        } else {
            None
        }
    }

    fn get<'r>(&self, row: &'r StringRecord, name: &str) -> &'r str {
        self.0.get(name).and_then(|i| row.get(*i)).unwrap_or("")
    }
}

/// Reads a whole CSV file. `InvalidFile` when it is not one of the known kinds, or empty.
pub fn parse_csv(bytes: &[u8], now: i64) -> Result<ParsedCsv, SessionError> {
    let text = std::str::from_utf8(bytes).map_err(|_| SessionError::InvalidFile)?;
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    // Quotes come in pairs. One left open would hide every line after it.
    if text.bytes().filter(|b| *b == b'"').count() % 2 != 0 {
        return Err(SessionError::InvalidFile);
    }
    let mut reader = csv::ReaderBuilder::new()
        .flexible(true)
        .from_reader(text.as_bytes());
    let header = reader.headers().map_err(|_| SessionError::InvalidFile)?;
    let width = header.len();
    let columns = Columns::read(header);
    let source = columns.source().ok_or(SessionError::InvalidFile)?;
    let mut parsed = ParsedCsv {
        source,
        entries: Vec::new(),
        rejected: Vec::new(),
    };
    for row in reader.records() {
        let row = row.map_err(|_| SessionError::InvalidFile)?;
        if parsed.entries.len() + parsed.rejected.len() >= MAX_ROWS {
            return Err(SessionError::InvalidFile);
        }
        let entry = if row.len() != width {
            None
        } else if source == CsvSource::Bitwarden {
            bitwarden_entry(&columns, &row, now)
        } else {
            browser_entry(&columns, &row, now)
        };
        match entry {
            Some(entry) => parsed.entries.push(entry),
            None => parsed
                .rejected
                .push(row.position().map_or(0, csv::Position::line)),
        }
    }
    if parsed.entries.is_empty() && parsed.rejected.is_empty() {
        return Err(SessionError::InvalidFile);
    }
    Ok(parsed)
}

/// `None` when the row holds nothing worth keeping.
fn login_entry(
    name: &str,
    url: &str,
    username: &str,
    password: &str,
    notes: SecretText,
    now: i64,
) -> Option<Entry> {
    if url.is_empty() && username.is_empty() && password.is_empty() && notes.expose().is_empty() {
        return None;
    }
    let title = match name.trim() {
        "" => site(url).unwrap_or_else(|| "Sans titre".into()),
        name => name.to_string(),
    };
    let kind = EntryKind::Login {
        url: url.to_string(),
        username: username.to_string(),
        password: SecretText::new(password),
        notes,
        password_history: Vec::new(),
    };
    Some(Entry::new(title, kind, now))
}

fn browser_entry(columns: &Columns, row: &StringRecord, now: i64) -> Option<Entry> {
    let get = |name| columns.get(row, name);
    login_entry(
        get("name"),
        get("url").trim(),
        get("username"),
        get("password"),
        SecretText::new(get("note")),
        now,
    )
}

fn bitwarden_entry(columns: &Columns, row: &StringRecord, now: i64) -> Option<Entry> {
    let get = |name| columns.get(row, name);
    let (url, other_urls) = split_urls(get("login_uri").trim());
    // Sized first: growing would leave copies of the text behind.
    let mut notes = String::with_capacity(row.as_slice().len() + 64);
    let mut add = |label: &str, value: &str| {
        if !value.is_empty() {
            if !notes.is_empty() {
                notes.push('\n');
            }
            notes.push_str(label);
            notes.push_str(value);
        }
    };
    add("", get("notes"));
    add("", get("fields"));
    if !other_urls.is_empty() {
        add("Autre adresse : ", other_urls);
    }
    add("TOTP : ", get("login_totp"));
    let notes = SecretText::new(notes);

    let mut entry = match get("type") {
        "login" => login_entry(
            get("name"),
            url,
            get("login_username"),
            get("login_password"),
            notes,
            now,
        )?,
        "note" => {
            let name = get("name").trim();
            if name.is_empty() && notes.expose().is_empty() {
                return None;
            }
            let title = if name.is_empty() { "Sans titre" } else { name };
            Entry::new(title, EntryKind::SecureNote { text: notes }, now)
        }
        _ => return None,
    };
    entry.favorite = get("favorite") == "1";
    entry.folder = Some(get("folder").trim())
        .filter(|folder| !folder.is_empty())
        .map(str::to_string);
    Some(entry)
}

/// Bitwarden joins several addresses with commas: the first one, then the rest. A comma inside a
/// single address splits nothing.
fn split_urls(text: &str) -> (&str, &str) {
    text.match_indices(',')
        .find(|(i, _)| {
            text[i + 1..]
                .split(['/', ','])
                .next()
                .is_some_and(|s| s.ends_with(':'))
        })
        .map_or((text, ""), |(i, _)| (&text[..i], &text[i + 1..]))
}

/// `host[:port]` of a web address, `None` for anything else.
fn site(address: &str) -> Option<String> {
    let url = url::Url::parse(address).ok()?;
    let host = url.host_str()?;
    Some(match url.port() {
        Some(port) => format!("{host}:{port}"),
        None => host.to_string(),
    })
}

/// For each new entry, whether the vault (or an earlier new entry) already has all it says: same
/// site, user and password, and no other notes. The trash does not count.
pub fn duplicates(current: &[Entry], new: &[Entry]) -> Vec<bool> {
    fn key(entry: &Entry) -> ((String, &str, &str), &str) {
        match &entry.kind {
            EntryKind::Login {
                url,
                username,
                password,
                notes,
                ..
            } => (
                (
                    site(url).unwrap_or_else(|| url.clone()),
                    username.as_str(),
                    password.expose(),
                ),
                notes.expose(),
            ),
            // A site never holds a line break: no clash with a login.
            EntryKind::SecureNote { text } => {
                ((format!("\n{}", entry.title), "", ""), text.expose())
            }
        }
    }
    let mut known: HashMap<_, HashSet<&str>> = HashMap::new();
    for entry in current.iter().filter(|e| e.deleted_at.is_none()) {
        let (key, notes) = key(entry);
        known.entry(key).or_default().insert(notes);
    }
    new.iter()
        .map(|entry| {
            let (key, notes) = key(entry);
            let all = known.entry(key).or_default();
            let duplicate = all.contains(notes) || (notes.is_empty() && !all.is_empty());
            all.insert(notes);
            duplicate
        })
        .collect()
}

/// Every entry outside the trash, passwords readable. Tags and password history are left out.
pub fn export_csv(entries: &[Entry]) -> Result<Zeroizing<Vec<u8>>, SessionError> {
    let kept = || entries.iter().filter(|e| e.deleted_at.is_none());
    // Large enough for every quote doubled: growing would leave copies behind.
    let size: usize = kept()
        .map(|e| {
            let text = match &e.kind {
                EntryKind::Login {
                    url,
                    username,
                    password,
                    notes,
                    ..
                } => url.len() + username.len() + password.expose().len() + notes.expose().len(),
                EntryKind::SecureNote { text } => text.expose().len(),
            };
            2 * (text + e.title.len() + e.folder.as_ref().map_or(0, String::len)) + 64
        })
        .sum();
    let mut out = Zeroizing::new(Vec::with_capacity(size + 256));
    let mut writer = csv::Writer::from_writer(&mut *out);
    let mut write = |row: [&str; 11]| {
        writer
            .write_record(row)
            .map_err(|_| SessionError::ExportFailed)
    };
    write(EXPORT_COLUMNS)?;
    for entry in kept() {
        let folder = entry.folder.as_deref().unwrap_or("");
        let favorite = if entry.favorite { "1" } else { "" };
        let title = entry.title.as_str();
        match &entry.kind {
            EntryKind::Login {
                url,
                username,
                password,
                notes,
                ..
            } => write([
                folder,
                favorite,
                "login",
                title,
                notes.expose(),
                "",
                "0",
                url,
                username,
                password.expose(),
                "",
            ])?,
            EntryKind::SecureNote { text } => write([
                folder,
                favorite,
                "note",
                title,
                text.expose(),
                "",
                "0",
                "",
                "",
                "",
                "",
            ])?,
        }
    }
    writer.flush().map_err(|_| SessionError::ExportFailed)?;
    drop(writer);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_000;

    fn parse(text: &str) -> ParsedCsv {
        parse_csv(text.as_bytes(), NOW).unwrap()
    }

    /// (title, url, username, password, notes) of a login.
    fn login(e: &Entry) -> (&str, &str, &str, &str, &str) {
        match &e.kind {
            EntryKind::Login {
                url,
                username,
                password,
                notes,
                ..
            } => (&e.title, url, username, password.expose(), notes.expose()),
            EntryKind::SecureNote { .. } => panic!("not a login"),
        }
    }

    #[test]
    fn reads_chrome_with_quotes_line_breaks_and_a_bom() {
        let csv = parse(
            "\u{feff}name,url,username,password,note\r\n\
             Site,https://site.test/login,alice,\"a,b\"\"c é\",\"ligne 1\nligne 2\"\r\n\
             ,https://www.autre.test/x,bob,=1+1,\r\n",
        );
        assert_eq!(csv.source, CsvSource::Chrome);
        assert!(csv.rejected.is_empty());
        assert_eq!(
            login(&csv.entries[0]),
            (
                "Site",
                "https://site.test/login",
                "alice",
                "a,b\"c é",
                "ligne 1\nligne 2"
            )
        );
        // No name: the site instead. A password is never changed.
        assert_eq!(login(&csv.entries[1]).0, "www.autre.test");
        assert_eq!(login(&csv.entries[1]).3, "=1+1");
        assert_eq!(csv.entries[0].created_at, NOW);
    }

    #[test]
    fn reads_firefox_and_columns_in_any_order() {
        let csv = parse(
            "\"password\",\"url\",\"username\",\"httpRealm\",\"formActionOrigin\",\"guid\"\n\
             \" pw \",\"https://site.test\",\"alice\",\"\",\"https://site.test\",\"{1}\"\n",
        );
        assert_eq!(csv.source, CsvSource::Firefox);
        // Spaces around a password belong to it.
        assert_eq!(
            login(&csv.entries[0]),
            ("site.test", "https://site.test", "alice", " pw ", "")
        );
    }

    #[test]
    fn reads_bitwarden_and_keeps_what_cipher_has_no_field_for() {
        let csv = parse(
            "folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\n\
             Perso,1,login,Site,mémo,PIN: 1234,0,\"https://a.test,https://b.test/x\",alice,pw,JBSW\n\
             ,,note,Wifi,le code,Pièce: salon,0,,,,\n\
             ,,card,Carte,,,0,,,,\n",
        );
        assert_eq!(csv.source, CsvSource::Bitwarden);
        let site = &csv.entries[0];
        assert!(site.favorite);
        assert_eq!(site.folder.as_deref(), Some("Perso"));
        assert_eq!(
            login(site),
            (
                "Site",
                "https://a.test",
                "alice",
                "pw",
                "mémo\nPIN: 1234\nAutre adresse : https://b.test/x\nTOTP : JBSW"
            )
        );
        let EntryKind::SecureNote { text } = &csv.entries[1].kind else {
            panic!("not a note")
        };
        assert_eq!(text.expose(), "le code\nPièce: salon");
        assert_eq!(csv.entries[1].folder, None);
        assert_eq!(csv.rejected, [4], "a kind that Cipher does not know");
    }

    #[test]
    fn unreadable_lines_are_reported_and_the_others_kept() {
        let csv = parse(
            "name,url,username,password\nA,https://a.test,a,1\nB,b\n,,,\nC,https://c.test,c,3\n",
        );
        assert_eq!(csv.entries.len(), 2);
        assert_eq!(csv.rejected, [3, 4]);
    }

    #[test]
    fn other_files_are_refused_whole() {
        let bad: [&[u8]; 7] = [
            b"",
            b"a,b,c\n1,2,3\n",
            b"url,password\nhttps://a.test,x\n",
            b"CPHR\x00\x01\xff\xfe",
            b"name,url,username,password\nA,https://a.test,a,\xe9t\xe9\n",
            // An open quote would swallow every later line.
            b"name,url,username,password\nA,https://a.test,a,\"1\nB,https://b.test,b,2\n",
            b"name,url,username,password\n",
        ];
        for bytes in bad {
            assert!(
                matches!(parse_csv(bytes, NOW), Err(SessionError::InvalidFile)),
                "{}",
                String::from_utf8_lossy(bytes)
            );
        }
        let mut many = String::from("name,url,username,password\n");
        many.push_str(&"A,https://a.test,a,1\n".repeat(MAX_ROWS + 1));
        assert!(parse_csv(many.as_bytes(), NOW).is_err());
    }

    fn chrome(rows: &str) -> Vec<Entry> {
        parse(&format!("name,url,username,password,note\n{rows}")).entries
    }

    #[test]
    fn only_true_duplicates_are_left_out() {
        let mut current =
            chrome("A,https://a.test/login,alice,pw,mémo\nB,https://b.test,bob,pw,\n");
        current[1].deleted_at = Some(1);
        let new = chrome(
            "A,https://a.test,alice,pw,\n\
             A,https://A.test/autre,alice,pw,mémo\n\
             A,https://a.test,alice,autre,\n\
             A,https://a.test,alice,pw,autre mémo\n\
             A,https://a.test:8443,alice,pw,\n\
             B,https://b.test,bob,pw,\n\
             B,https://b.test,bob,pw,\n",
        );
        // Same site, user and password: left out unless its notes say something new. One in the
        // trash does not count. The last line repeats the one before.
        assert_eq!(
            duplicates(&current, &new),
            [true, true, false, false, false, false, true]
        );
    }

    #[test]
    fn an_exported_csv_is_read_back_identical() {
        let mut entries = parse(
            "folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\n\
             Perso,1,login,Site,\"a\nb\",,0,https://a.test,alice,\"p\"\"w,;é\",\n\
             ,,note,Wifi,le code,,0,,,,\n",
        )
        .entries;
        let mut trashed = entries[0].clone();
        trashed.deleted_at = Some(1);
        entries.push(trashed);
        let csv = export_csv(&entries).unwrap();
        assert!(csv.starts_with(b"folder,favorite,type,name,notes"));
        let back = parse_csv(&csv, NOW).unwrap();
        assert!(back.rejected.is_empty());
        assert_eq!(back.entries.len(), 2, "the trash stays out");
        for (a, b) in entries.iter().zip(&back.entries) {
            assert_eq!(
                (&a.title, &a.kind, a.favorite),
                (&b.title, &b.kind, b.favorite)
            );
            assert_eq!(a.folder, b.folder);
        }
    }

    #[test]
    fn a_hostile_csv_never_panics() {
        let samples = [
            "name,url,username,password,note\nSite,https://a.example,u,\"p,\"\"q\"\"\",n\n",
            "url,username,password,httpRealm,guid\nhttps://a.example,é,p,,{1}\n",
            "folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\n\
             é,1,login,n,\"a\nb\",f: 1,0,\"https://a.example,https://b.example\",u,p,t\n,,note,n,x,,0,,,,\n",
        ];
        let mut rng = crate::damage::rng();
        for _ in 0..5_000 {
            for sample in samples {
                let file =
                    crate::damage::damaged(&mut rng, sample.as_bytes(), b"\",\n\r:/\xc3\xef");
                if let Ok(parsed) = parse_csv(&file, 1) {
                    // What is read can be compared and written again.
                    duplicates(&parsed.entries, &parsed.entries);
                    export_csv(&parsed.entries).unwrap();
                }
            }
        }
    }
}
