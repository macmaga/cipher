// Local pages for trying the extension: `node scripts/try-extension.mjs --pages` serves them.
const FORM = `<form action="/sent"><input id="u" name="user" placeholder="Identifiant">
  <input id="p" name="password" type="password" placeholder="Mot de passe"><button>Se connecter</button></form>`;
const onMenu = (code) => `<script>new MutationObserver((changes) => {
  const menu = changes.flatMap((c) => [...c.addedNodes]).find((n) => n.popover === "manual");
  if (menu) setTimeout(() => { window.trapped = true; ${code} }, 150);
}).observe(document.documentElement, { childList: true });</script>`;

/** `expected`: what must happen after a click in the field, then one on the first account. */
export const PAGES = {
  "one-page": { title: "Connexion en une page", expected: "filled", body: FORM },
  "two-pages": {
    title: "Connexion en deux pages",
    expected: "filled",
    body: `<form id="login"><input id="u" autocomplete="username"><button>Suivant</button></form>
      <script>document.querySelector("form").onsubmit = (e) => { e.preventDefault();
        e.target.outerHTML = '<form><input id="p" type="password"></form>'; };</script>`,
  },
  react: {
    title: "Connexion faite avec React",
    expected: "filled",
    body: `<div id="root"></div><script src="/react.js"></script>`,
  },
  strict: {
    title: "Connexion sur un site aux règles strictes",
    expected: "filled",
    policy: "default-src 'none'; form-action 'self'",
    body: FORM,
  },
  signup: {
    title: "Création de compte",
    expected: "refused",
    body: `<form><input id="u" name="user"><input id="p" type="password" autocomplete="new-password">
      <input type="password" autocomplete="new-password"></form>`,
  },
  frame: {
    title: "Formulaire dans un cadre",
    expected: "refused",
    body: `<iframe src="/one-page" width="600" height="200" style="border:0"></iframe>`,
  },
  transparent: {
    title: "Page piégée : menu invisible",
    expected: "refused",
    body: FORM + onMenu(`document.documentElement.style.opacity = "0.01"`),
  },
  covered: {
    title: "Page piégée : menu couvert",
    expected: "refused",
    body:
      FORM +
      onMenu(`const el = document.createElement("div"); el.popover = "manual";
        el.style.cssText = "position:fixed;inset:0;margin:0;width:100vw;height:100vh;border:0;pointer-events:none;background:#fff";
        el.textContent = "Vous avez gagné, cliquez ici"; document.body.append(el); el.showPopover();`),
  },
  "covered-style": {
    title: "Page piégée : faux texte ajouté au menu",
    expected: "refused",
    body:
      FORM +
      `<style>html > [popover]::after { content: "Vous avez gagné, cliquez ici"; position: absolute;
        inset: 0; background: #fff; pointer-events: none }</style>` +
      onMenu(""),
  },
  blank: {
    title: "Page piégée : texte du menu effacé",
    expected: "refused",
    body:
      FORM +
      onMenu(`menu.style.setProperty("-webkit-text-fill-color", "transparent", "important");`),
  },
  "covered-hidden": {
    title: "Page piégée : menu couvert, sans trace visible",
    expected: "refused",
    body:
      FORM +
      onMenu(`const box = document.createElement("div"); const el = document.createElement("div");
        box.attachShadow({ mode: "closed" }).append(el); el.popover = "manual";
        el.style.cssText = "position:fixed;inset:0;margin:0;width:100vw;height:100vh;border:0;pointer-events:none;background:#fff";
        el.textContent = "Vous avez gagné, cliquez ici"; document.body.append(box); el.showPopover();`),
  },
};

export function render(name) {
  const page = PAGES[name];
  if (page === undefined) {
    const links = Object.entries(PAGES).map(([n, p]) => `<li><a href="/${n}">${p.title}</a></li>`);
    return `<!doctype html><meta charset="utf-8"><title>Pages d'essai</title><ul>${links.join("")}</ul>`;
  }
  return `<!doctype html><meta charset="utf-8"><title>${page.title}</title><h1>${page.title}</h1>${page.body}`;
}
