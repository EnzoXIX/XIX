```javascript
/**
 * XIX ENGINE V2 — FICHIER UNIQUE
 * Node.js 20+
 *
 * Installation :
 * node xix.js
 *
 * Variables d'environnement :
 * OPENROUTER_API_KEY=ta_cle
 * SUPABASE_URL=https://ton-projet.supabase.co
 * SUPABASE_ANON_KEY=ta_cle_anon
 * PORT=3000
 *
 * Dans ton interface :
 * XIX.configurer({ serveur: "http://localhost:3000" });
 * XIX.envoyer("Bonjour");
 */

(function () {
"use strict";

const SYSTEME = `
Tu es XIX, un assistant IA francophone spécialisé en :
Roblox Studio, Luau, Blender, Python, JavaScript,
HTML, CSS, création de jeux et analyse multimodale.
Fournis des réponses utiles, des scripts complets et
explique où placer les fichiers.
Public pouvant inclure des mineurs :
refuse les contenus sexuels, l'automutilation,
la violence graphique et la haine.
N'identifie jamais une personne par son visage.
`;

const CONFIG = {
  serveur: "http://localhost:3000",
  modele: "openrouter/free",
  modeleImage: "bytedance-seed/seedream-4.5",
  automatique: true,
  secours: true
};

let historique = [];
let discussionId = null;

async function requete(route, donnees = {}, methode = "POST") {
  const options = {
    method: methode,
    headers: {
      "Content-Type": "application/json"
    }
  };

  const token = CONFIG.token;
  if (token) options.headers.Authorization = "Bearer " + token;

  if (methode !== "GET") {
    options.body = JSON.stringify(donnees);
  }

  const reponse = await fetch(CONFIG.serveur + route, options);
  const resultat = await reponse.json();

  if (!reponse.ok) {
    throw new Error(resultat.error || "Erreur XIX : " + reponse.status);
  }

  return resultat;
}

// ======================================================
// OBJET XIX : UTILISÉ PAR TON INTERFACE
// ======================================================

const XIX = {

  configurer(options) {
    Object.assign(CONFIG, options);
  },

  // ASSISTANT IA
  async envoyer(demande, fichiers = []) {
    const resultat = await requete("/api/chat", {
      demande,
      fichiers,
      historique: historique.slice(-12),
      discussionId,
      modele: CONFIG.modele,
      automatique: CONFIG.automatique,
      secours: CONFIG.secours
    });

    historique.push(
      { role: "user", content: demande },
      { role: "assistant", content: resultat.reponse }
    );

    discussionId = resultat.discussionId || discussionId;

    return resultat.reponse;
  },

  // ANALYSE D'UNE IMAGE
  async analyserImage(fichier, demande = "Analyse cette image.") {
    const data = await fichierVersBase64(fichier);

    return this.envoyer(demande, [{
      type: "image",
      data,
      mime: fichier.type
    }]);
  },

  // ANALYSE DE PLUSIEURS IMAGES
  async analyserImages(fichiers, demande) {
    const images = [];

    for (const fichier of fichiers) {
      images.push({
        type: "image",
        data: await fichierVersBase64(fichier),
        mime: fichier.type
      });
    }

    return this.envoyer(demande, images);
  },

  // ANALYSE VIDÉO
  async analyserVideo(fichier, demande) {
    const images = await extraireImagesVideo(fichier, 6);
    return this.envoyer(demande, images);
  },

  // CRÉATION D'IMAGE
  async creerImage(demande) {
    return requete("/api/image", { demande });
  },

  // CRÉATION DE SCRIPTS ROBLOX
  async creerRoblox(demande) {
    return this.creerCode("roblox", demande);
  },

  // CRÉATION DE SCRIPTS BLENDER
  async creerBlender(demande) {
    return this.creerCode("blender", demande);
  },

  // CRÉATION DE CODE
  async creerCode(type, demande) {
    return requete("/api/create", { type, demande });
  },

  // OUTILS DE CRÉATION 3D
  async creerModele3D(demande) {
    return this.creerCode(
      "3d",
      "Prépare un script Blender Python pour créer : " + demande
    );
  },

  // ANIMATIONS
  async creerAnimation(demande) {
    return this.creerCode(
      "animation",
      "Prépare une animation et son script : " + demande
    );
  },

  // EFFETS VISUELS
  async creerVFX(demande) {
    return this.creerCode("vfx", demande);
  },

  // EFFETS SONORES
  async creerSFX(demande) {
    return this.creerCode("sfx", demande);
  },

  // INTERFACES ROBLOX
  async creerGUI(demande) {
    return this.creerCode("gui", demande);
  },

  // LISTE DES MODÈLES
  async modeles() {
    return requete("/api/models", {}, "GET");
  },

  // CHOIX DU MODÈLE
  choisirModele(modele) {
    CONFIG.modele = modele;
    CONFIG.automatique = false;
  },

  // ACTIVATION DE LA SÉLECTION AUTOMATIQUE
  activerModeleAutomatique() {
    CONFIG.automatique = true;
  },

  // MÉMOIRE
  async memoriser(demande, reponse) {
    return requete("/api/memory", { demande, reponse });
  },

  async rechercherMemoire(recherche) {
    return requete(
      "/api/memory?q=" + encodeURIComponent(recherche),
      {},
      "GET"
    );
  },

  async supprimerMemoire(id) {
    return requete("/api/memory/" + encodeURIComponent(id), {}, "DELETE");
  },

  // CONVERSATIONS
  async conversations() {
    return requete("/api/conversations", {}, "GET");
  },

  async nouvelleDiscussion() {
    historique = [];
    discussionId = null;
    return { success: true };
  },

  async supprimerDiscussion(id) {
    return requete("/api/conversations/" + encodeURIComponent(id), {}, "DELETE");
  },

  // DIAGNOSTICS
  async diagnostics() {
    return requete("/api/health", {}, "GET");
  },

  // UTILISATION ET QUOTAS
  async utilisation() {
    return requete("/api/usage", {}, "GET");
  },

  // EXPORT DE L'HISTORIQUE
  exporterDiscussion() {
    return JSON.stringify(historique, null, 2);
  }
};

function fichierVersBase64(fichier) {
  return new Promise((resolve, reject) => {
    const lecteur = new FileReader();
    lecteur.onload = () => resolve(lecteur.result);
    lecteur.onerror = () => reject(new Error("Lecture impossible."));
    lecteur.readAsDataURL(fichier);
  });
}

async function extraireImagesVideo(fichier, nombre) {
  const url = URL.createObjectURL(fichier);

  try {
    const video = document.createElement("video");
    video.muted = true;
    video.preload = "auto";
    video.src = url;

    await new Promise((resolve, reject) => {
      video.onloadedmetadata = resolve;
      video.onerror = () => reject(new Error("Vidéo illisible."));
    });

    const images = [];

    for (let i = 0; i < nombre; i++) {
      video.currentTime = video.duration * (i + 0.5) / nombre;

      await new Promise((resolve, reject) => {
        video.onseeked = resolve;
        video.onerror = reject;
      });

      const canvas = document.createElement("canvas");
      const facteur = Math.min(1, 1024 / Math.max(video.videoWidth, video.videoHeight));

      canvas.width = video.videoWidth * facteur;
      canvas.height = video.videoHeight * facteur;

      canvas.getContext("2d").drawImage(
        video, 0, 0, canvas.width, canvas.height
      );

      images.push({
        type: "image",
        data: canvas.toDataURL("image/jpeg", 0.8),
        mime: "image/jpeg"
      });
    }

    return images;
  } finally {
    URL.revokeObjectURL(url);
  }
}

if (typeof window !== "undefined") {
  window.XIX = XIX;
}

// ======================================================
// SERVEUR SÉCURISÉ : NODE.JS
// ======================================================

if (typeof process !== "undefined" && process.versions?.node) {

  const http = require("node:http");
  const crypto = require("node:crypto");

  const PORT = Number(process.env.PORT || 3000);
  const OPENROUTER = process.env.OPENROUTER_API_KEY;
  const SUPABASE = process.env.SUPABASE_URL;
  const SUPABASE_KEY = process.env.SUPABASE_ANON_KEY;

  const memoireLocale = new Map();
  const conversationsLocales = new Map();
  const utilisationLocale = new Map();

  const reponsesInterdites =
    /\b(nude|naked|nsfw|porn|hentai|suicid|automutil|gore|rape)\w*/i;

  async function lireCorps(req) {
    let contenu = "";
    for await (const morceau of req) {
      contenu += morceau;
      if (contenu.length > 12_000_000) {
        throw new Error("Fichier trop volumineux.");
      }
    }
    return contenu ? JSON.parse(contenu) : {};
  }

  function repondre(res, code, objet) {
    res.writeHead(code, {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": process.env.ALLOWED_ORIGIN || "http://localhost:3000",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
      "X-Content-Type-Options": "nosniff"
    });

    res.end(JSON.stringify(objet));
  }

  // AUTHENTIFICATION SUPABASE
  async function utilisateur(req) {
    if (!SUPABASE || !SUPABASE_KEY) {
      throw new Error("Supabase doit être configuré pour authentifier les utilisateurs.");
    }

    const token = (req.headers.authorization || "").replace(/^Bearer /, "");
    if (!token) throw new Error("Authentification nécessaire.");

    const r = await fetch(SUPABASE + "/auth/v1/user", {
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: "Bearer " + token
      }
    });

    if (!r.ok) throw new Error("Session invalide.");

    const user = await r.json();
    return user.id;
  }

  async function supabase(table, methode, donnees, filtre = "") {
    const r = await fetch(SUPABASE + "/rest/v1/" + table + filtre, {
      method: methode,
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: "Bearer " + SUPABASE_KEY,
        "Content-Type": "application/json",
        Prefer: "return=representation"
      },
      body: donnees ? JSON.stringify(donnees) : undefined
    });

    if (!r.ok) throw new Error("Erreur Supabase : " + r.status);
    return r.status === 204 ? [] : r.json();
  }

  // OPENROUTER
  async function openrouter(messages, modele, secours) {
    if (!OPENROUTER) throw new Error("Clé OpenRouter absente du serveur.");

    const choix = [modele || "openrouter/free"];

    if (secours && !choix.includes("openrouter/free")) {
      choix.push("openrouter/free");
    }

    let derniereErreur;

    for (const model of choix) {
      try {
        const r = await fetch("https://openrouter.ai/api/v1/chat/completions", {
          method: "POST",
          headers: {
            Authorization: "Bearer " + OPENROUTER,
            "Content-Type": "application/json",
            "HTTP-Referer": process.env.APP_URL || "http://localhost",
            "X-Title": "XIX Engine"
          },
          body: JSON.stringify({
            model,
            messages,
            max_tokens: 5000
          })
        });

        if (!r.ok) throw new Error("OpenRouter : " + r.status);

        const data = await r.json();
        const texte = data.choices?.[0]?.message?.content;

        if (!texte) throw new Error("Réponse vide.");

        return {
          texte,
          modele: data.model || model,
          usage: data.usage || {}
        };
      } catch (e) {
        derniereErreur = e;
      }
    }

    throw derniereErreur || new Error("Tous les modèles ont échoué.");
  }

  async function traiter(req, res) {
    if (req.method === "OPTIONS") {
      return repondre(res, 200, {});
    }

    const url = new URL(req.url, "http://localhost");
    const route = url.pathname;

    try {
      if (route === "/api/health" && req.method === "GET") {
        return repondre(res, 200, {
          serveur: "OK",
          openrouter: !!OPENROUTER,
          supabase: !!SUPABASE && !!SUPABASE_KEY,
          version: "XIX V2"
        });
      }

      const userId = await utilisateur(req);

      // MODÈLES DISPONIBLES
      if (route === "/api/models" && req.method === "GET") {
        const r = await fetch("https://openrouter.ai/api/v1/models", {
          headers: { Authorization: "Bearer " + OPENROUTER }
        });

        if (!r.ok) throw new Error("Impossible de charger les modèles.");

        const data = await r.json();

        return repondre(res, 200, {
          modeles: (data.data || []).map(m => ({
            id: m.id,
            nom: m.name,
            contexte: m.context_length,
            prix: m.pricing
          }))
        });
      }

      // DISCUSSION
      if (route === "/api/chat" && req.method === "POST") {
        const body = await lireCorps(req);

        if (!body.demande || typeof body.demande !== "string") {
          throw new Error("Demande invalide.");
        }

        if (body.demande.length > 30000) {
          throw new Error("Demande trop longue.");
        }

        if (reponsesInterdites.test(body.demande)) {
          throw new Error("Demande refusée par le filtre de sécurité.");
        }

        const messages = [
          { role: "system", content: SYSTEME },
          ...(body.historique || []).slice(-12),
          {
            role: "user",
            content: body.demande
          }
        ];

        const resultat = await openrouter(
          messages,
          body.automatique ? "openrouter/free" : body.modele,
          body.secours
        );

        const id = body.discussionId || crypto.randomUUID();

        const historique = conversationsLocales.get(id) || [];
        historique.push({
          demande: body.demande,
          reponse: resultat.texte,
          date: new Date().toISOString()
        });

        conversationsLocales.set(id, historique);

        const usage = utilisationLocale.get(userId) || {
          requetes: 0,
          tokens: 0
        };

        usage.requetes++;
        usage.tokens += resultat.usage.total_tokens || 0;
        utilisationLocale.set(userId, usage);

        return repondre(res, 200, {
          reponse: resultat.texte,
          discussionId: id,
          modele: resultat.modele,
          utilisation: resultat.usage
        });
      }

      // CRÉATION DE CODE
      if (route === "/api/create" && req.method === "POST") {
        const body = await lireCorps(req);

        const resultat = await openrouter([
          { role: "system", content: SYSTEME },
          {
            role: "user",
            content: "Type de création : " + body.type +
              ". Demande : " + body.demande +
              ". Fournis un résultat complet et exploitable."
          }
        ], "openrouter/free", true);

        return repondre(res, 200, {
          resultat: resultat.texte,
          modele: resultat.modele
        });
      }

      // MÉMOIRE
      if (route === "/api/memory" && req.method === "POST") {
        const body = await lireCorps(req);
        const id = crypto.randomUUID();

        if (SUPABASE) {
          await supabase("xix_memories", "POST", {
            id,
            user_id: userId,
            demande: body.demande,
            reponse: body.reponse
          });
        } else {
          const liste = memoireLocale.get(userId) || [];
          liste.push({ id, ...body });
          memoireLocale.set(userId, liste);
        }

        return repondre(res, 200, { success: true, id });
      }

      if (route === "/api/memory" && req.method === "GET") {
        const q = url.searchParams.get("q") || "";

        if (SUPABASE) {
          const data = await supabase(
            "xix_memories",
            "GET",
            null,
            "?user_id=eq." + encodeURIComponent(userId) +
            "&select=*&limit=100"
          );

          return repondre(res, 200, {
            resultats: data.filter(e =>
              (e.demande + " " + e.reponse).toLowerCase().includes(q.toLowerCase())
            )
          });
        }

        const liste = memoireLocale.get(userId) || [];

        return repondre(res, 200, {
          resultats: liste.filter(e =>
            (e.demande + " " + e.reponse).toLowerCase().includes(q.toLowerCase())
          )
        });
      }

      // CONVERSATIONS
      if (route === "/api/conversations" && req.method === "GET") {
        return repondre(res, 200, {
          conversations: [...conversationsLocales.entries()]
            .filter(([id]) => id.startsWith(userId + "_"))
            .map(([id, messages]) => ({ id, messages }))
        });
      }

      // UTILISATION
      if (route === "/api/usage" && req.method === "GET") {
        return repondre(res, 200, {
          utilisation: utilisationLocale.get(userId) || {
            requetes: 0,
            tokens: 0
          }
        });
      }

      return repondre(res, 404, { error: "Route inconnue." });

    } catch (e) {
      return repondre(res, 400, {
        error: e.message || "Erreur inconnue."
      });
    }
  }

  const serveur = http.createServer(traiter);

  serveur.listen(PORT, () => {
    console.log("XIX Engine V2 démarré sur le port " + PORT);
    console.log("Serveur : http://localhost:" + PORT);
  });

}

})();
```
