/**
 * XIX V3 : application complète en un seul fichier (Node.js 20+)
 * Windows PowerShell :  $env:OPENROUTER_API_KEY="ta_cle"; node xix.js
 * Mac / Linux        :  OPENROUTER_API_KEY=ta_cle node xix.js
 * Puis ouvre http://localhost:3000
 */
"use strict";
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const PORT = Number(process.env.PORT || 3000);
const CLE = process.env.OPENROUTER_API_KEY;
const FICHIER = path.join(__dirname, "xix-data.json");
const MODELE_IMAGE = "bytedance-seed/seedream-4.5"; // modèle payant

const SYSTEME = `Tu es XIX, un assistant IA francophone expert en Roblox Studio, Luau, Blender, Python, JavaScript, HTML, CSS et création de jeux.
Donne des scripts complets et dis où placer chaque fichier.
Le public peut inclure des mineurs : refuse les contenus sexuels, la violence graphique, la haine et toute aide à l'automutilation.
Si quelqu'un semble en détresse, réponds avec bienveillance et indique le 3114 (France) ou le 112 en cas d'urgence.
N'identifie jamais une personne par son visage.`;

const MODES = {
  discussion: "",
  roblox: "Crée des scripts Luau. Précise le type (Script, LocalScript, ModuleScript) et l'emplacement.",
  gui: "Crée une interface Roblox entièrement générée par un LocalScript.",
  blender: "Crée un script Python bpy exécutable dans l'éditeur de texte de Blender.",
  modele3d: "Crée un script Blender bpy qui modélise l'objet demandé, avec ses matériaux.",
  animation: "Crée une animation et son script (Roblox ou Blender).",
  vfx: "Crée des effets visuels Roblox (ParticleEmitter, Beam, Trail, Tween) par script.",
  sfx: "Crée le script Roblox qui gère les effets sonores. Ne prétends pas produire de fichier audio.",
  code: "Écris le programme demandé en entier."
};

let base = { discussions: {} };
if (fs.existsSync(FICHIER)) base = JSON.parse(fs.readFileSync(FICHIER, "utf8"));
const sauver = () => fs.writeFileSync(FICHIER, JSON.stringify(base));

async function ia(corps) {
  if (!CLE) throw new Error("Clé OpenRouter absente : définis OPENROUTER_API_KEY puis relance.");
  const r = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: "Bearer " + CLE, "Content-Type": "application/json" },
    body: JSON.stringify(corps)
  });
  const d = await r.json();
  if (!r.ok) throw new Error("OpenRouter : " + (d.error?.message || r.status));
  return d.choices?.[0]?.message || {};
}

async function lire(req) {
  const morceaux = [];
  let taille = 0;
  for await (const m of req) {
    taille += m.length;
    if (taille > 15e6) throw new Error("Fichiers trop volumineux.");
    morceaux.push(m);
  }
  return JSON.parse(Buffer.concat(morceaux).toString("utf8"));
}

async function chat({ id, demande, mode, images = [] }) {
  if (typeof demande !== "string" || !demande.trim()) throw new Error("Écris une demande.");
  const d = base.discussions[id] || { id: crypto.randomUUID(), titre: demande.slice(0, 40), messages: [] };
  const contenu = images.length
    ? [{ type: "text", text: demande }, ...images.slice(0, 6).map(url => ({ type: "image_url", image_url: { url } }))]
    : demande;
  const m = await ia({
    model: "openrouter/free",
    max_tokens: 5000,
    messages: [
      { role: "system", content: SYSTEME + "\n" + (MODES[mode] || "") },
      ...d.messages.slice(-12),
      { role: "user", content: contenu }
    ]
  });
  if (!m.content) throw new Error("Réponse vide, réessaie.");
  d.messages.push({ role: "user", content: demande }, { role: "assistant", content: m.content });
  base.discussions[d.id] = d;
  sauver();
  return { id: d.id, reponse: m.content };
}

async function image({ demande }) {
  if (!demande?.trim()) throw new Error("Décris l'image voulue.");
  const m = await ia({
    model: MODELE_IMAGE,
    modalities: ["image"],
    messages: [{ role: "user", content: "Image tout public, sans contenu sexuel ni violent. " + demande }]
  });
  const url = m.images?.[0]?.image_url?.url;
  if (!url) throw new Error("Aucune image reçue.");
  return { image: url };
}

const PAGE = `<!doctype html><html lang="fr"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>XIX</title>
<style>
:root{--fond:#eef1f8;--carte:#fff;--texte:#17203a;--bleu:#3346d3;--trait:#cbd2e6;color-scheme:light dark}
@media(prefers-color-scheme:dark){:root{--fond:#121728;--carte:#1c2339;--texte:#e8ebf7;--bleu:#8c9bff;--trait:#333d5e}}
*{box-sizing:border-box}body{margin:0;height:100vh;display:flex;background:var(--fond);color:var(--texte);font:15px/1.5 "Trebuchet MS",sans-serif}
aside{width:230px;padding:14px;border-right:1px solid var(--trait);overflow:auto}
h1{margin:0 0 12px;font-size:44px;color:var(--bleu);letter-spacing:-2px}
main{flex:1;display:flex;flex-direction:column;min-width:0}
#fil{flex:1;overflow:auto;padding:20px}
.msg{max-width:780px;margin:0 auto 14px;white-space:pre-wrap;overflow-wrap:anywhere}
.moi{border-left:3px solid var(--bleu);padding-left:12px}
pre{background:var(--carte);border:1px solid var(--trait);border-radius:6px;padding:12px;overflow:auto}
img{max-width:100%}
form{display:flex;flex-wrap:wrap;gap:8px;padding:14px;border-top:1px solid var(--trait)}
textarea{width:100%;height:80px}
textarea,select,button,input{font:inherit;color:inherit;background:var(--carte);border:1px solid var(--trait);border-radius:6px;padding:7px 10px}
button{cursor:pointer}#envoyer{margin-left:auto;background:var(--bleu);color:var(--fond)}
aside button{width:100%;margin-bottom:6px;text-align:left;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
@media(max-width:650px){body{flex-direction:column}aside{width:auto;max-height:28vh}h1{font-size:28px}main{min-height:0}}
</style>
<aside><h1>XIX</h1><button id="neuf">Nouvelle discussion</button><button id="suppr">Supprimer la discussion</button><div id="liste"></div></aside>
<main><div id="fil"></div>
<form id="f">
<textarea id="t" placeholder="Que veux-tu créer ?" aria-label="Ta demande"></textarea>
<select id="mode" aria-label="Type de création">
<option value="discussion">Discussion</option><option value="roblox">Script Roblox</option><option value="gui">Interface Roblox</option>
<option value="blender">Script Blender</option><option value="modele3d">Modèle 3D</option><option value="animation">Animation</option>
<option value="vfx">Effets visuels</option><option value="sfx">Effets sonores</option><option value="code">Programme</option>
<option value="image">Image (payant)</option></select>
<input type="file" id="fichiers" accept="image/*,video/*" multiple aria-label="Images ou vidéo">
<button id="envoyer">Envoyer</button>
</form></main>
<script>
const $ = s => document.getElementById(s);
let id = null;
async function api(route, corps) {
  const r = await fetch(route, corps ? {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(corps)} : {});
  const d = await r.json();
  if (!r.ok) throw new Error(d.error);
  return d;
}
function el(balise, texte, parent) {
  const e = document.createElement(balise);
  e.textContent = texte; parent.appendChild(e); return e;
}
function afficher(texte, moi) {
  const bloc = el("div", "", $("fil")); bloc.className = "msg" + (moi ? " moi" : "");
  texte.split(String.fromCharCode(96).repeat(3)).forEach((p, i) => {
    if (i % 2 === 0) return el("span", p, bloc);
    const code = p.slice(p.indexOf("\\n") + 1);
    const b = el("button", "Copier le code", bloc);
    b.onclick = () => navigator.clipboard.writeText(code).then(() => b.textContent = "Code copié");
    el("pre", code, bloc);
  });
  $("fil").scrollTop = $("fil").scrollHeight;
  return bloc;
}
async function lister() {
  const d = await api("/api/discussions");
  $("liste").textContent = "";
  d.forEach(x => el("button", x.titre, $("liste")).onclick = () => {
    id = x.id; $("fil").textContent = "";
    x.messages.forEach(m => afficher(m.content, m.role === "user"));
  });
}
const lireImage = f => new Promise((ok, non) => { const l = new FileReader(); l.onload = () => ok(l.result); l.onerror = non; l.readAsDataURL(f); });
async function imagesVideo(f) {
  const v = document.createElement("video"), sorties = [];
  v.muted = true; v.src = URL.createObjectURL(f);
  await new Promise((ok, non) => { v.onloadeddata = ok; v.onerror = () => non(new Error("Vidéo illisible.")); });
  for (let i = 0; i < 6; i++) {
    await new Promise(ok => { v.onseeked = ok; v.currentTime = v.duration * (i + 0.5) / 6; });
    const c = document.createElement("canvas"), k = Math.min(1, 1024 / Math.max(v.videoWidth, v.videoHeight));
    c.width = v.videoWidth * k; c.height = v.videoHeight * k;
    c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
    sorties.push(c.toDataURL("image/jpeg", 0.8));
  }
  URL.revokeObjectURL(v.src);
  return sorties;
}
$("f").onsubmit = async e => {
  e.preventDefault();
  const demande = $("t").value.trim(), mode = $("mode").value;
  if (!demande) return;
  $("envoyer").disabled = true;
  afficher(demande, true);
  const attente = afficher("XIX travaille…");
  try {
    if (mode === "image") {
      const r = await api("/api/image", {demande});
      attente.textContent = ""; el("img", "", attente).src = r.image;
    } else {
      let images = [];
      for (const f of $("fichiers").files) images.push(...(f.type.startsWith("video") ? await imagesVideo(f) : [await lireImage(f)]));
      const r = await api("/api/chat", {id, demande, mode, images});
      id = r.id; attente.remove(); afficher(r.reponse); await lister();
    }
    $("t").value = ""; $("fichiers").value = "";
  } catch (err) { attente.textContent = "Erreur : " + err.message; }
  $("envoyer").disabled = false;
};
$("neuf").onclick = () => { id = null; $("fil").textContent = ""; };
$("suppr").onclick = async () => { if (!id) return; await api("/api/supprimer", {id}); $("neuf").onclick(); lister(); };
lister();
</script></html>`;

http.createServer(async (req, res) => {
  const json = (code, o) => {
    res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(o));
  };
  try {
    // Refuse les demandes venant d'autres sites web
    const hotes = ["localhost:" + PORT, "127.0.0.1:" + PORT];
    if (!hotes.includes(req.headers.host)) return json(403, { error: "Accès refusé." });
    if (req.method === "POST" && req.headers["content-type"] !== "application/json") return json(403, { error: "Accès refusé." });

    if (req.method === "GET" && req.url === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(PAGE);
    }
    if (req.method === "GET" && req.url === "/api/discussions") return json(200, Object.values(base.discussions));
    if (req.method === "POST" && req.url === "/api/chat") return json(200, await chat(await lire(req)));
    if (req.method === "POST" && req.url === "/api/image") return json(200, await image(await lire(req)));
    if (req.method === "POST" && req.url === "/api/supprimer") {
      delete base.discussions[(await lire(req)).id];
      sauver();
      return json(200, { ok: true });
    }
    json(404, { error: "Route inconnue." });
  } catch (e) {
    json(400, { error: e.message });
  }
}).listen(PORT, "127.0.0.1", () => console.log("XIX est prêt : http://localhost:" + PORT));
