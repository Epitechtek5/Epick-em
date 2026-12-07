# ADR-012 — Terraform pour les add-ons du cluster

- **Statut :** Proposé
- **Date :** 2026-12-07
- **Décideurs :** équipe devops
- **Issue liée :** #283

## Contexte

L'infrastructure en ligne (ADR-005) est provisionnée par Ansible, et l'application par le CD (`helm upgrade`). Rien ne lit l'état réel du cluster avant d'agir : une modification manuelle (dérive) entre le dépôt et ce qui tourne est invisible, et un changement d'infrastructure n'a ni plan relu ni approbation.

Contraintes : une seule instance (`production`, epickem.eu), projet étudiant, secrets hors du dépôt (ADR-007), pas de fournisseur cloud à piloter par API (le serveur est une instance créée à la main).

## Options étudiées

### Option A — Tout garder dans Ansible
- ✅ Rien à changer.
- ❌ Pas de plan, pas d'état, pas de détection de dérive.

### Option B — Tout migrer vers Terraform, serveur compris
- ✅ Un seul outil.
- ❌ Le durcissement du système, le pare-feu et l'installation de k3s sont de la configuration de machine : Terraform y est mal adapté (provisioners SSH, pas d'idempotence native).

### Option C — Terraform pour les add-ons du cluster, Ansible pour la machine
- ✅ Terraform fait ce qu'il fait bien : refresh de l'état réel, plan, apply.
- ✅ Le plan est relu en PR et l'apply est approuvé.
- ❌ Deux outils, avec une frontière à respecter.

## Décision

Option C.

| Couche | Outil | Contenu |
|---|---|---|
| Machine | Ansible | système, comptes, SSH, pare-feu, swap, k3s, Helm, namespace et Secret applicatif (valeurs du vault) |
| Add-ons du cluster | **Terraform** (`deploy/terraform`) | cert-manager, `ClusterIssuer` `letsencrypt` |
| Application | CD (`cd.yml`, `helm --atomic`) | chart `epickem` au SHA testé par la CI |

L'application reste hors de Terraform : son tag d'image change à chaque merge et le CD la déploie déjà avec retour arrière automatique. Les Secrets restent hors de l'état Terraform (il serait un second endroit où lire des mots de passe).

Le flux : `terraform plan -detailed-exitcode` lit l'état réel (refresh) et le compare au code ; le code de sortie 2 signale des changements, et seulement alors `terraform apply` applique **le plan relu**, après approbation. Une exécution planifiée quotidienne fait le plan seul et échoue en cas de dérive. L'état est distant (stockage objet S3), verrouillé et hors du dépôt.

## Conséquences

- **Positives :** dérive détectée, changements d'infrastructure relus et approuvés, état partagé.
- **Négatives / coûts acceptés :** un bucket d'état à entretenir ; le rôle Ansible `cert_manager` disparaît (cert-manager et l'émetteur se gèrent désormais par Terraform) ; l'accès au cluster du CI passe par le tunnel SSH existant.
- **Actions à mener :** voir [`docs/exploitation/terraform.md`](../exploitation/terraform.md) (bucket, environnements GitHub, reprise de l'existant).
