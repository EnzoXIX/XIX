bl_info = {
    "name": "XIX",
    "author": "XIX",
    "version": (0, 4, 0),
    "blender": (4, 2, 0),
    "location": "Vue 3D > touche N > onglet XIX",
    "description": "Assistant IA pour Blender et Roblox via OpenRouter",
    "category": "3D View",
}

import ast
import json
import os
import queue
import re
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime

import bpy


URL = "https://openrouter.ai/api/v1/chat/completions"
NOMS = {"BLENDER": "script_ia.py", "ROBLOX": "script_roblox.luau"}
TACHE_RESULTATS = queue.Queue()
TACHE_ACTIVE = False
TACHE_THREAD = None

CONSIGNES = {
    "BLENDER": (
        "Tu es un développeur expert Blender Python (bpy). "
        "Réponds uniquement avec un script Python complet, sans Markdown. "
        "Préserve les objets existants sauf demande explicite contraire. "
        "N'utilise pas de réseau, fichiers, commandes système ou subprocess. "
        "Seuls imports permis : bpy, bmesh, math, mathutils, random. "
        "Privilégie des fonctions claires, des noms explicites et des opérations réversibles. "
        "Pour les modèles, crée une hiérarchie cohérente, des matériaux et une géométrie "
        "adaptée au temps réel lorsque c'est demandé. "
        "Pour les animations, utilise keyframe_insert. "
        "Le script doit être compatible avec la version de Blender indiquée par l'utilisateur."
    ),
    "ROBLOX": (
        "Tu es un développeur expert Roblox Luau. "
        "Réponds uniquement avec le code Luau complet. "
        "Indique en commentaires le type de script (Script, LocalScript ou ModuleScript) "
        "et son emplacement exact dans Roblox Studio. "
        "Valide côté serveur toute action demandée par un client. "
        "Ne fais jamais confiance aux RemoteEvents envoyés par le client. "
        "Explique les dépendances dans des commentaires concis."
    ),
}


# ---------------------------------------------------------------------------
# Réseau : cette fonction est exécutée dans un thread secondaire.
# Ne jamais accéder à bpy depuis ce thread.
# ---------------------------------------------------------------------------

def extraire_code(texte):
    """Retire un éventuel bloc Markdown autour du code retourné."""
    texte = (texte or "").strip()
    bloc = re.search(r"```(?:python|py|lua|luau)?\s*\n(.*?)```", texte, re.I | re.S)
    if bloc:
        return bloc.group(1).strip()
    return texte


def demander_ia(cle, modele, messages, timeout=120):
    corps = json.dumps({
        "model": modele,
        "messages": messages,
        "temperature": 0.35,
    }).encode("utf-8")

    requete = urllib.request.Request(
        URL,
        data=corps,
        headers={
            "Authorization": "Bearer " + cle,
            "Content-Type": "application/json",
            "HTTP-Referer": "https://openrouter.ai/",
            "X-Title": "XIX Blender",
        },
        method="POST",
    )

    try:
        with urllib.request.urlopen(requete, timeout=timeout) as reponse:
            resultat = json.load(reponse)
    except urllib.error.HTTPError as erreur:
        detail = erreur.read().decode("utf-8", errors="replace")[:1500]
        raise RuntimeError(f"Erreur HTTP {erreur.code}: {detail}") from erreur
    except urllib.error.URLError as erreur:
        raise RuntimeError(f"Connexion impossible : {erreur.reason}") from erreur
    except TimeoutError as erreur:
        raise RuntimeError("Le serveur a dépassé le délai autorisé.") from erreur

    choix = resultat.get("choices") or []
    if not choix:
        raise RuntimeError("Le service IA n'a retourné aucun choix.")
    contenu = (choix[0].get("message") or {}).get("content")
    if not isinstance(contenu, str) or not contenu.strip():
        raise RuntimeError("La réponse du modèle est vide ou invalide.")
    return extraire_code(contenu)


def worker_generation(cle, modele, messages, identifiant):
    """Travail réseau isolé. Le résultat est récupéré par un timer Blender."""
    try:
        code = demander_ia(cle, modele, messages)
        TACHE_RESULTATS.put({
            "id": identifiant,
            "ok": True,
            "code": code,
            "error": "",
        })
    except Exception as erreur:
        TACHE_RESULTATS.put({
            "id": identifiant,
            "ok": False,
            "code": "",
            "error": str(erreur),
        })


# ---------------------------------------------------------------------------
# Analyse et garde-fous.
# IMPORTANT : ce contrôle statique n'est PAS un bac à sable Python.
# ---------------------------------------------------------------------------

IMPORTS_AUTORISES = {"bpy", "bmesh", "math", "mathutils", "random"}
NOMS_INTERDITS = {
    "eval", "exec", "compile", "open", "__import__",
    "input", "breakpoint", "globals", "locals",
}
ATTRIBUTS_INTERDITS = {
    "system", "popen", "Popen", "call", "run",
    "urlopen", "socket", "connect",
}


def verifier_script_python(code):
    """Vérifie la syntaxe et bloque quelques motifs manifestement risqués."""
    try:
        arbre = ast.parse(code)
    except SyntaxError as erreur:
        return False, f"Erreur de syntaxe ligne {erreur.lineno}: {erreur.msg}"

    for noeud in ast.walk(arbre):
        if isinstance(noeud, (ast.Import, ast.ImportFrom)):
            if isinstance(noeud, ast.Import):
                modules = [alias.name for alias in noeud.names]
            else:
                modules = [noeud.module or ""]
            for module in modules:
                if module.split(".")[0] not in IMPORTS_AUTORISES:
                    return False, f"Import bloqué : {module}"
        if isinstance(noeud, ast.Name) and noeud.id in NOMS_INTERDITS:
            return False, f"Nom potentiellement dangereux détecté : {noeud.id}"
        if isinstance(noeud, ast.Attribute) and noeud.attr in ATTRIBUTS_INTERDITS:
            return False, f"Attribut potentiellement dangereux : {noeud.attr}"

    return True, "Syntaxe valide. Contrôle statique élémentaire réussi."


def analyser_scene(context, limite=80):
    """Construit un résumé textuel de la scène, sans transmettre de fichier."""
    scene = context.scene
    lignes = [
        f"Blender : {bpy.app.version_string}",
        f"Scène : {scene.name}",
        f"Nombre d'objets : {len(scene.objects)}",
        f"Objets sélectionnés : {len(context.selected_objects)}",
    ]

    objets = list(scene.objects)[:limite]
    for obj in objets:
        dims = tuple(round(float(v), 3) for v in obj.dimensions)
        loc = tuple(round(float(v), 3) for v in obj.location)
        mats = [m.name for m in obj.data.materials if m] if hasattr(obj.data, "materials") else []
        lignes.append(
            f"- {obj.name} | type={obj.type} | dimensions={dims} "
            f"| position={loc} | matériaux={mats}"
        )

    if len(scene.objects) > limite:
        lignes.append(f"... {len(scene.objects) - limite} autres objets non détaillés.")

    return "\n".join(lignes)


def sauvegarder_ancienne_version(texte):
    """Crée une copie horodatée du script avant de le remplacer."""
    if texte is None or not texte.as_string().strip():
        return None
    horodatage = datetime.now().strftime("%Y%m%d_%H%M%S")
    nom = f"{texte.name}_backup_{horodatage}"
    copie = bpy.data.texts.new(nom)
    copie.write(texte.as_string())
    return copie.name


def enregistrer_code(mode, code):
    nom = NOMS[mode]
    texte = bpy.data.texts.get(nom)
    sauvegarde = sauvegarder_ancienne_version(texte)
    if texte is None:
        texte = bpy.data.texts.new(nom)
    else:
        texte.clear()
    texte.write(code)
    return texte, sauvegarde


# ---------------------------------------------------------------------------
# Préférences
# ---------------------------------------------------------------------------

class XIX_Preferences(bpy.types.AddonPreferences):
    bl_idname = __name__

    cle: bpy.props.StringProperty(
        name="Clé OpenRouter",
        subtype="PASSWORD",
    )
    modele: bpy.props.StringProperty(
        name="Modèle",
        default="openrouter/free",
    )
    inclure_scene: bpy.props.BoolProperty(
        name="Inclure le résumé de la scène Blender",
        default=True,
    )
    garder_historique: bpy.props.BoolProperty(
        name="Conserver le contexte de conversation",
        default=True,
    )

    def draw(self, context):
        layout = self.layout
        layout.prop(self, "cle")
        layout.prop(self, "modele")
        layout.prop(self, "inclure_scene")
        layout.prop(self, "garder_historique")
        layout.label(text="La clé est stockée dans les préférences Blender.")


# ---------------------------------------------------------------------------
# Gestion des tâches asynchrones
# ---------------------------------------------------------------------------

def traiter_resultats():
    """Timer exécuté sur le thread principal de Blender."""
    global TACHE_ACTIVE
    try:
        resultat = TACHE_RESULTATS.get_nowait()
    except queue.Empty:
        return 0.25

    TACHE_ACTIVE = False
    scene = bpy.context.scene
    if scene is None:
        return None

    if resultat["id"] != scene.xix_tache_id:
        return 0.25

    if not resultat["ok"]:
        scene.xix_statut = "Échec de génération"
        scene.xix_erreur = resultat["error"]
        return None

    mode = scene.xix_mode
    code = resultat["code"]

    if mode == "BLENDER":
        valide, message = verifier_script_python(code)
        if not valide:
            scene.xix_statut = "Code reçu, validation échouée"
            scene.xix_erreur = message
            # Le code reste disponible pour inspection, mais n'est pas exécuté.
        else:
            scene.xix_erreur = ""
            scene.xix_statut = message
    else:
        scene.xix_erreur = ""
        scene.xix_statut = "Script Luau reçu. Vérification Roblox à effectuer."

    texte, backup = enregistrer_code(mode, code)
    scene.xix_dernier_script = texte.name
    scene.xix_derniere_sauvegarde = backup or ""
    scene.xix_statut += f" | Prêt : {texte.name}"
    return None


def lancer_generation(cle, modele, messages, scene):
    global TACHE_ACTIVE, TACHE_THREAD

    if TACHE_ACTIVE:
        raise RuntimeError("Une génération est déjà en cours.")

    TACHE_ACTIVE = True
    scene.xix_tache_id += 1
    identifiant = scene.xix_tache_id
    scene.xix_statut = "Génération en cours..."
    scene.xix_erreur = ""

    TACHE_THREAD = threading.Thread(
        target=worker_generation,
        args=(cle, modele, messages, identifiant),
        daemon=True,
    )
    TACHE_THREAD.start()

    if not bpy.app.timers.is_registered(traiter_resultats):
        bpy.app.timers.register(traiter_resultats, first_interval=0.25)


# ---------------------------------------------------------------------------
# Opérateurs
# ---------------------------------------------------------------------------

class XIX_OT_generer(bpy.types.Operator):
    bl_idname = "xix.generer"
    bl_label = "Générer le script"
    bl_description = "Envoie la demande à OpenRouter sans bloquer l'interface"

    def execute(self, context):
        scene = context.scene
        demande = scene.xix_demande.strip()
        if not demande:
            self.report({"ERROR"}, "Écris d'abord ta demande.")
            return {"CANCELLED"}

        prefs = context.preferences.addons[__name__].preferences
        if not prefs.cle:
            self.report({"ERROR"}, "Ajoute ta clé dans les préférences de l'extension.")
            return {"CANCELLED"}

        if not getattr(bpy.app, "online_access", True):
            self.report({"ERROR"}, "Active l'accès en ligne dans Blender.")
            return {"CANCELLED"}

        mode = scene.xix_mode
        consignes = CONSIGNES[mode]
        contexte = ""

        if mode == "BLENDER" and prefs.inclure_scene:
            contexte = "\n\nCONTEXTE DE LA SCÈNE :\n" + analyser_scene(context)

        messages = [{"role": "system", "content": consignes}]
        if prefs.garder_historique and scene.xix_historique.strip():
            try:
                historique = json.loads(scene.xix_historique)
                if isinstance(historique, list):
                    messages.extend(historique[-10:])
            except (ValueError, TypeError):
                scene.xix_historique = "[]"

        messages.append({
            "role": "user",
            "content": demande + contexte,
        })

        try:
            lancer_generation(prefs.cle, prefs.modele, messages, scene)
        except Exception as erreur:
            self.report({"ERROR"}, str(erreur))
            return {"CANCELLED"}

        # Conserve une fenêtre limitée de conversation.
        if prefs.garder_historique:
            try:
                historique = json.loads(scene.xix_historique or "[]")
            except ValueError:
                historique = []
            historique.append({"role": "user", "content": demande})
            scene.xix_historique = json.dumps(historique[-10:], ensure_ascii=False)

        self.report({"INFO"}, "Génération lancée en arrière-plan.")
        return {"FINISHED"}


class XIX_OT_verifier(bpy.types.Operator):
    bl_idname = "xix.verifier"
    bl_label = "Vérifier le script"

    def execute(self, context):
        texte = bpy.data.texts.get(NOMS["BLENDER"])
        if texte is None:
            self.report({"ERROR"}, "Aucun script Blender à vérifier.")
            return {"CANCELLED"}

        valide, message = verifier_script_python(texte.as_string())
        context.scene.xix_statut = message
        if valide:
            self.report({"INFO"}, message)
            return {"FINISHED"}

        context.scene.xix_erreur = message
        self.report({"ERROR"}, message)
        return {"CANCELLED"}


class XIX_OT_executer(bpy.types.Operator):
    bl_idname = "xix.executer"
    bl_label = "Exécuter dans Blender"
    bl_options = {"REGISTER", "UNDO"}

    confirmer: bpy.props.BoolProperty(
        name="J'ai relu le script et j'accepte son exécution",
        default=False,
    )

    def invoke(self, context, event):
        return context.window_manager.invoke_props_dialog(self, width=440)

    def draw(self, context):
        layout = self.layout
        layout.label(text="Un script Python peut modifier toute la scène.")
        layout.label(text="Le contrôle statique ne garantit pas son innocuité.")
        layout.prop(self, "confirmer")

    def execute(self, context):
        texte = bpy.data.texts.get(NOMS["BLENDER"])
        if texte is None:
            self.report({"ERROR"}, "Génère d'abord un script.")
            return {"CANCELLED"}
        if not self.confirmer:
            self.report({"WARNING"}, "Confirme la relecture du script.")
            return {"CANCELLED"}

        code = texte.as_string()
        valide, message = verifier_script_python(code)
        if not valide:
            context.scene.xix_erreur = message
            self.report({"ERROR"}, message)
            return {"CANCELLED"}

        try:
            # Exécution dans Blender : ce n'est PAS une sandbox.
            exec(compile(code, texte.name, "exec"), {"bpy": bpy})
            context.scene.xix_erreur = ""
            context.scene.xix_statut = "Script exécuté."
            self.report({"INFO"}, "Script exécuté. Vérifie le résultat dans la scène.")
        except Exception as erreur:
            context.scene.xix_erreur = f"{type(erreur).__name__}: {erreur}"
            context.scene.xix_statut = "Erreur pendant l'exécution."
            self.report({"ERROR"}, context.scene.xix_erreur)
            return {"CANCELLED"}

        return {"FINISHED"}


class XIX_OT_corriger(bpy.types.Operator):
    bl_idname = "xix.corriger"
    bl_label = "Demander une correction à l'IA"

    def execute(self, context):
        scene = context.scene
        texte = bpy.data.texts.get(NOMS["BLENDER"])
        if texte is None:
            self.report({"ERROR"}, "Aucun script Blender à corriger.")
            return {"CANCELLED"}
        if not scene.xix_erreur.strip():
            self.report({"ERROR"}, "Aucune erreur à transmettre.")
            return {"CANCELLED"}

        scene.xix_demande = (
            "Corrige le script complet ci-dessous. Explique la cause dans ta réflexion "
            "mais renvoie uniquement le code corrigé. Préserve son objectif.\n\n"
            f"Erreur : {scene.xix_erreur}\n\n"
            f"Script :\n{texte.as_string()}"
        )
        return bpy.ops.xix.generer()


class XIX_OT_copier(bpy.types.Operator):
    bl_idname = "xix.copier"
    bl_label = "Copier pour Roblox Studio"

    def execute(self, context):
        texte = bpy.data.texts.get(NOMS["ROBLOX"])
        if texte is None:
            self.report({"ERROR"}, "Génère d'abord un script Roblox.")
            return {"CANCELLED"}
        context.window_manager.clipboard = texte.as_string()
        self.report({"INFO"}, "Code copié dans le presse-papiers.")
        return {"FINISHED"}


class XIX_OT_effacer_historique(bpy.types.Operator):
    bl_idname = "xix.effacer_historique"
    bl_label = "Effacer l'historique"

    def execute(self, context):
        context.scene.xix_historique = "[]"
        self.report({"INFO"}, "Historique de conversation effacé.")
        return {"FINISHED"}


class XIX_OT_exporter(bpy.types.Operator):
    bl_idname = "xix.exporter"
    bl_label = "Exporter la sélection en FBX"

    chemin: bpy.props.StringProperty(
        name="Fichier FBX",
        subtype="FILE_PATH",
        default="//xix_export.fbx",
    )

    def invoke(self, context, event):
        if not context.selected_objects:
            self.report({"ERROR"}, "Sélectionne les objets à exporter.")
            return {"CANCELLED"}
        nom = bpy.path.clean_name(context.selected_objects[0].name)
        self.chemin = os.path.join(os.path.expanduser("~"), nom + ".fbx")
        context.window_manager.fileselect_add(self)
        return {"RUNNING_MODAL"}

    def execute(self, context):
        if not context.selected_objects:
            self.report({"ERROR"}, "Aucun objet sélectionné.")
            return {"CANCELLED"}
        try:
            bpy.ops.export_scene.fbx(
                filepath=bpy.path.abspath(self.chemin),
                use_selection=True,
                apply_scale_options="FBX_SCALE_ALL",
                add_leaf_bones=False,
                bake_anim=True,
            )
        except Exception as erreur:
            self.report({"ERROR"}, f"Export FBX impossible : {erreur}")
            return {"CANCELLED"}

        self.report({"INFO"}, f"Export terminé : {self.chemin}")
        return {"FINISHED"}


# ---------------------------------------------------------------------------
# Interface
# ---------------------------------------------------------------------------

class XIX_PT_panneau(bpy.types.Panel):
    bl_label = "XIX"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "XIX"

    def draw(self, context):
        scene = context.scene
        layout = self.layout

        layout.prop(scene, "xix_mode", expand=True)
        layout.prop(scene, "xix_demande", text="")
        layout.operator("xix.generer", icon="FILE_SCRIPT")

        layout.separator()
        layout.label(text="État : " + (scene.xix_statut or "En attente"))

        if scene.xix_erreur:
            box = layout.box()
            box.alert = True
            box.label(text="Diagnostic")
            box.label(text=scene.xix_erreur[:240])
            if scene.xix_mode == "BLENDER":
                box.operator("xix.corriger", icon="FILE_REFRESH")

        if scene.xix_mode == "BLENDER":
            layout.separator()
            layout.operator("xix.verifier", icon="CHECKMARK")
            layout.operator("xix.executer", icon="PLAY")
            layout.operator("xix.exporter", icon="EXPORT")
        else:
            layout.operator("xix.copier", icon="COPYDOWN")

        layout.separator()
        layout.label(text="Dernier script : " + (scene.xix_dernier_script or "Aucun"))
        if scene.xix_derniere_sauvegarde:
            layout.label(text="Sauvegarde : " + scene.xix_derniere_sauvegarde)
        layout.operator("xix.effacer_historique", icon="TRASH")


CLASSES = (
    XIX_Preferences,
    XIX_OT_generer,
    XIX_OT_verifier,
    XIX_OT_executer,
    XIX_OT_corriger,
    XIX_OT_copier,
    XIX_OT_effacer_historique,
    XIX_OT_exporter,
    XIX_PT_panneau,
)


def register():
    for classe in CLASSES:
        bpy.utils.register_class(classe)

    bpy.types.Scene.xix_demande = bpy.props.StringProperty(
        name="Demande",
        description="Décris ce que XIX doit créer ou modifier",
    )
    bpy.types.Scene.xix_erreur = bpy.props.StringProperty(name="Erreur")
    bpy.types.Scene.xix_statut = bpy.props.StringProperty(name="Statut")
    bpy.types.Scene.xix_mode = bpy.props.EnumProperty(
        name="Mode",
        items=[
            ("BLENDER", "Blender", "Générer des scripts Python bpy"),
            ("ROBLOX", "Roblox", "Générer des scripts Luau"),
        ],
        default="BLENDER",
    )
    bpy.types.Scene.xix_historique = bpy.props.StringProperty(
        name="Historique JSON",
        default="[]",
    )
    bpy.types.Scene.xix_tache_id = bpy.props.IntProperty(default=0)
    bpy.types.Scene.xix_dernier_script = bpy.props.StringProperty(default="")
    bpy.types.Scene.xix_derniere_sauvegarde = bpy.props.StringProperty(default="")


def unregister():
    if bpy.app.timers.is_registered(traiter_resultats):
        bpy.app.timers.unregister(traiter_resultats)

    proprietes = (
        "xix_demande",
        "xix_erreur",
        "xix_statut",
        "xix_mode",
        "xix_historique",
        "xix_tache_id",
        "xix_dernier_script",
        "xix_derniere_sauvegarde",
    )
    for nom in proprietes:
        if hasattr(bpy.types.Scene, nom):
            delattr(bpy.types.Scene, nom)

    for classe in reversed(CLASSES):
        bpy.utils.unregister_class(classe)


if __name__ == "__main__":
    register()

