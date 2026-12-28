BASE DE MODÈLE DE LANGAGE (mini GPT, caractère par caractère)

Installation :  pip install torch
Entraîner    :  python base_modele.py entrainer mes_textes.txt   (crée modele.pt)
Générer      :  python base_modele.py generer "Bonjour"

Le modèle apprend à prédire le caractère suivant à partir de ton fichier texte.
Plus le fichier est gros et varié, mieux il apprend (au moins quelques centaines de Ko).
"""
import sys
import torch
import torch.nn as nn
import torch.nn.functional as F

CONFIG = {
    "bloc": 128,       # longueur du contexte (nombre de caractères vus d'un coup)
    "dim": 128,        # taille des représentations
    "tetes": 4,        # têtes d'attention (dim doit être divisible par tetes)
    "couches": 4,      # nombre de blocs empilés
    "lr": 3e-4,        # vitesse d'apprentissage
    "pas": 3000,       # nombre d'étapes d'entraînement
    "lot": 32,         # exemples par étape
    "dropout": 0.1,
}
DEVICE = "cuda" if torch.cuda.is_available() else "cpu"


class Bloc(nn.Module):
    def __init__(self, dim, tetes, bloc, dropout):
        super().__init__()
        self.norm1 = nn.LayerNorm(dim)
        self.att = nn.MultiheadAttention(dim, tetes, dropout=dropout, batch_first=True)
        self.norm2 = nn.LayerNorm(dim)
        self.ff = nn.Sequential(
            nn.Linear(dim, 4 * dim), nn.GELU(), nn.Linear(4 * dim, dim), nn.Dropout(dropout)
        )
        # Masque : un caractère ne peut pas "voir" les caractères qui suivent
        self.register_buffer("masque", torch.triu(torch.ones(bloc, bloc, dtype=torch.bool), 1))

    def forward(self, x):
        t = x.size(1)
        h = self.norm1(x)
        a, _ = self.att(h, h, h, attn_mask=self.masque[:t, :t], need_weights=False)
        x = x + a
        return x + self.ff(self.norm2(x))


class MiniGPT(nn.Module):
    def __init__(self, vocab, c):
        super().__init__()
        self.bloc = c["bloc"]
        self.emb = nn.Embedding(vocab, c["dim"])
        self.pos = nn.Embedding(c["bloc"], c["dim"])
        self.blocs = nn.Sequential(
            *[Bloc(c["dim"], c["tetes"], c["bloc"], c["dropout"]) for _ in range(c["couches"])]
        )
        self.norm = nn.LayerNorm(c["dim"])
        self.sortie = nn.Linear(c["dim"], vocab)

    def forward(self, x, cibles=None):
        pos = torch.arange(x.size(1), device=x.device)
        h = self.blocs(self.emb(x) + self.pos(pos))
        logits = self.sortie(self.norm(h))
        perte = None
        if cibles is not None:
            perte = F.cross_entropy(logits.reshape(-1, logits.size(-1)), cibles.reshape(-1))
        return logits, perte


def lot(donnees, taille, bloc):
    debut = torch.randint(len(donnees) - bloc - 1, (taille,))
    x = torch.stack([donnees[i:i + bloc] for i in debut])
    y = torch.stack([donnees[i + 1:i + bloc + 1] for i in debut])
    return x.to(DEVICE), y.to(DEVICE)


def entrainer(chemin):
    texte = open(chemin, encoding="utf-8").read()
    chars = sorted(set(texte))
    stoi = {c: i for i, c in enumerate(chars)}
    donnees = torch.tensor([stoi[c] for c in texte], dtype=torch.long)

    modele = MiniGPT(len(chars), CONFIG).to(DEVICE)
    opt = torch.optim.AdamW(modele.parameters(), lr=CONFIG["lr"])
    print(f"Caractères différents : {len(chars)}")
    print(f"Paramètres : {sum(p.numel() for p in modele.parameters()):,}")

    modele.train()
    for pas in range(1, CONFIG["pas"] + 1):
        x, y = lot(donnees, CONFIG["lot"], CONFIG["bloc"])
        _, perte = modele(x, y)
        opt.zero_grad()
        perte.backward()
        opt.step()
        if pas == 1 or pas % 200 == 0:
            print(f"étape {pas} / {CONFIG['pas']}  perte {perte.item():.3f}")

    torch.save({"etat": modele.state_dict(), "chars": chars, "config": CONFIG}, "modele.pt")
    print("Modèle sauvegardé dans modele.pt")


def generer(invite, longueur=300, temperature=0.8):
    sauv = torch.load("modele.pt", map_location=DEVICE, weights_only=False)
    chars, c = sauv["chars"], sauv["config"]
    stoi = {ch: i for i, ch in enumerate(chars)}
    itos = {i: ch for ch, i in stoi.items()}

    modele = MiniGPT(len(chars), c).to(DEVICE)
    modele.load_state_dict(sauv["etat"])
    modele.eval()

    ids = [stoi[ch] for ch in invite if ch in stoi] or [0]
    x = torch.tensor([ids], device=DEVICE)
    with torch.no_grad():
        for _ in range(longueur):
            logits, _ = modele(x[:, -c["bloc"]:])
            probas = F.softmax(logits[:, -1] / temperature, dim=-1)
            suivant = torch.multinomial(probas, 1)
            x = torch.cat([x, suivant], dim=1)
    return "".join(itos[i] for i in x[0].tolist())


if __name__ == "__main__":
    if len(sys.argv) < 3 or sys.argv[1] not in ("entrainer", "generer"):
        print(__doc__)
        sys.exit(1)
    if sys.argv[1] == "entrainer":
        entrainer(sys.argv[2])
    else:
        print(generer(sys.argv[2]))
