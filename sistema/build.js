// Monta public/escala.html (arquivo único) a partir de sistema/template.html,
// dos scripts sistema/0*.js e dos logos em assets/.  Uso: node sistema/build.js
const fs = require("fs");
const path = require("path");

const dir = __dirname;
const raiz = path.join(dir, "..");
const dataUrl = (arq, tipo) => `data:${tipo};base64,${fs.readFileSync(path.join(raiz, "assets", arq)).toString("base64")}`;

const scripts = fs.readdirSync(dir).filter((f) => /^0\d-.*\.js$/.test(f)).sort();
const js = scripts.map((f) => `// ---- ${f}\n${fs.readFileSync(path.join(dir, f), "utf8")}`).join("\n");
if (/<\/script/i.test(js)) throw new Error("Os scripts não podem conter </script literal.");

const html = fs.readFileSync(path.join(dir, "template.html"), "utf8")
  .replace("{{LOGO_ASELC}}", () => dataUrl("image1.jpeg", "image/jpeg"))
  .replace("{{LOGO_UPA}}", () => dataUrl("image2.png", "image/png"))
  .replace("{{LOGO_BELEM}}", () => dataUrl("image3.png", "image/png"))
  .replace("{{APP_JS}}", () => js);

const saida = path.join(raiz, "public", "escala.html");
fs.writeFileSync(saida, html);
console.log(`public/escala.html gerado (${(html.length / 1024).toFixed(0)} KB, scripts: ${scripts.join(", ")})`);
