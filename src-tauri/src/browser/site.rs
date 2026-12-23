//! Which entry belongs to which page. Only the exact address is filled: a flaw on a lesser
//! sub-domain must not be enough to steal the account of the main one.

use url::{Host, Url};

/// Scheme, host and port of a web page.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Origin {
    https: bool,
    host: Host<String>,
    /// `None` for the usual port of the scheme.
    port: Option<u16>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SiteMatch {
    /// Same address: may be filled.
    Exact,
    /// Another sub-domain of the same site: shown, filled only after a question in Cipher.
    SameSite,
}

impl Origin {
    /// `http`/`https` only. An address holding a user name or a password is refused.
    pub fn parse(raw: &str) -> Option<Origin> {
        let url = Url::parse(raw.trim()).ok()?;
        let https = match url.scheme() {
            "https" => true,
            "http" => false,
            _ => return None,
        };
        if !url.username().is_empty() || url.password().is_some() {
            return None;
        }
        let host = match url.host()? {
            Host::Domain(name) => Host::Domain(name.strip_suffix('.').unwrap_or(name).to_string()),
            Host::Ipv4(ip) => Host::Ipv4(ip),
            Host::Ipv6(ip) => Host::Ipv6(ip),
        };
        // `Url` already drops the usual port of the scheme.
        let port = url.port();
        Some(Origin { https, host, port })
    }

    pub fn to_url(&self) -> String {
        let scheme = if self.https { "https" } else { "http" };
        let port = self.port.map(|p| format!(":{p}")).unwrap_or_default();
        format!("{scheme}://{}{port}", self.host)
    }

    /// The registrable domain ("google.com" for "accounts.google.com").
    fn site(&self) -> Option<&str> {
        match &self.host {
            Host::Domain(name) => psl::domain_str(name),
            _ => None,
        }
    }

    /// Same machine: "www." makes no difference.
    fn same_host(&self, other: &Origin) -> bool {
        match (&self.host, &other.host) {
            (Host::Domain(a), Host::Domain(b)) => without_www(a) == without_www(b),
            (a, b) => a == b,
        }
    }
}

fn without_www(name: &str) -> &str {
    name.strip_prefix("www.")
        .filter(|rest| psl::domain_str(rest).is_some())
        .unwrap_or(name)
}

/// How `entry_url`, as typed in the vault, fits `page`. An address without a scheme is `https`.
pub fn match_site(entry_url: &str, page: &Origin) -> Option<SiteMatch> {
    let raw = entry_url.trim();
    let entry = if raw.contains("://") {
        Origin::parse(raw)?
    } else {
        Origin::parse(&format!("https://{raw}"))?
    };
    if (entry.https && !page.https) || entry.port != page.port {
        return None;
    }
    if entry.same_host(page) {
        return Some(SiteMatch::Exact);
    }
    let site = entry.site()?;
    (page.site() == Some(site)).then_some(SiteMatch::SameSite)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(entry: &str, page: &str) -> Option<SiteMatch> {
        match_site(entry, &Origin::parse(page).unwrap())
    }

    #[test]
    fn exact_host_matches_with_or_without_www() {
        for entry in [
            "https://github.com/login?a=1",
            "github.com",
            " GitHub.com/x ",
            "www.github.com",
        ] {
            for page in [
                "https://github.com",
                "https://www.github.com",
                "https://github.com./",
            ] {
                assert_eq!(at(entry, page), Some(SiteMatch::Exact), "{entry} {page}");
            }
        }
    }

    #[test]
    fn subdomain_is_same_site_only() {
        assert_eq!(
            at("google.com", "https://accounts.google.com"),
            Some(SiteMatch::SameSite)
        );
        assert_eq!(
            at("https://accounts.google.com", "https://google.com"),
            Some(SiteMatch::SameSite)
        );
        assert_eq!(
            at("https://a.google.com", "https://b.google.com"),
            Some(SiteMatch::SameSite)
        );
    }

    #[test]
    fn lookalike_hosts_never_match() {
        for page in [
            "https://github.com.evil.test",
            "https://evil-github.com",
            "https://githubb.com",
            "https://github.co",
            // Cyrillic "і" instead of "i".
            "https://g\u{456}thub.com",
        ] {
            assert_eq!(at("https://github.com", page), None, "{page}");
        }
        assert_eq!(Origin::parse("https://github.com@evil.test"), None);
        assert_eq!(
            at("https://github.com@evil.test", "https://evil.test"),
            None
        );
    }

    #[test]
    fn public_suffixes_are_not_sites() {
        assert_eq!(at("a.co.uk", "https://b.co.uk"), None);
        assert_eq!(at("x.github.io", "https://y.github.io"), None);
        assert_eq!(at("co.uk", "https://a.co.uk"), None);
    }

    #[test]
    fn https_entry_never_matches_http_page() {
        assert_eq!(at("https://a.test", "http://a.test"), None);
        assert_eq!(at("a.test", "http://a.test"), None);
        assert_eq!(at("https://a.test", "http://b.a.test"), None);
    }

    #[test]
    fn http_entry_matches_https_page() {
        assert_eq!(
            at("http://a.test", "https://a.test"),
            Some(SiteMatch::Exact)
        );
        assert_eq!(at("http://a.test", "http://a.test"), Some(SiteMatch::Exact));
    }

    #[test]
    fn ports_must_match() {
        assert_eq!(at("https://a.test:8443", "https://a.test"), None);
        assert_eq!(at("https://a.test", "https://b.a.test:8443"), None);
        assert_eq!(
            at("a.test:8443", "https://a.test:8443"),
            Some(SiteMatch::Exact)
        );
        assert_eq!(
            at("https://a.test:443", "https://a.test"),
            Some(SiteMatch::Exact)
        );
    }

    #[test]
    fn ip_addresses_and_short_names_match_exactly_only() {
        assert_eq!(
            at("http://192.168.1.1", "http://192.168.1.1"),
            Some(SiteMatch::Exact)
        );
        assert_eq!(at("http://192.168.1.1", "http://192.168.1.2"), None);
        assert_eq!(at("http://nas", "http://nas"), Some(SiteMatch::Exact));
        assert_eq!(at("http://nas", "http://a.nas"), None);
    }

    #[test]
    fn other_addresses_are_refused() {
        for raw in [
            "",
            "file:///c:/x",
            "about:blank",
            "javascript:alert(1)",
            "chrome://settings",
        ] {
            assert_eq!(Origin::parse(raw), None, "{raw}");
            assert_eq!(at(raw, "https://a.test"), None, "{raw}");
        }
    }

    #[test]
    fn to_url_keeps_scheme_host_and_port_only() {
        let url = |raw| Origin::parse(raw).unwrap().to_url();
        assert_eq!(
            url("https://accounts.google.com/a?b#c"),
            "https://accounts.google.com"
        );
        assert_eq!(url("http://a.test:8080/x"), "http://a.test:8080");
        assert_eq!(url("http://[::1]:80/x"), "http://[::1]");
    }
}
