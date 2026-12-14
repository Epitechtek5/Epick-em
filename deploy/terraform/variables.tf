variable "cert_manager_version" {
  description = "Version du chart cert-manager (épinglée : une mise à jour est un changement relu)."
  type        = string
  default     = "v1.19.1"
}

variable "acme_email" {
  description = "Adresse de contact Let's Encrypt (avis d'expiration)."
  type        = string
}

variable "acme_server" {
  description = "Serveur ACME. Utiliser le staging pour essayer sans consommer le quota."
  type        = string
  default     = "https://acme-v02.api.letsencrypt.org/directory"
}
