# Reprise de l'existant : le cert-manager installé par Ansible entre dans l'état au premier
# `apply` au lieu d'être recréé. Sans effet une fois la ressource dans l'état.
import {
  to = helm_release.cert_manager
  id = "cert-manager/cert-manager"
}
