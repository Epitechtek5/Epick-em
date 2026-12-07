# Add-ons du cluster k3s (ADR-012). Le serveur lui-même (système, pare-feu, k3s, Secrets) reste
# à Ansible ; l'application (chart `epickem`) est déployée par le CD avec le SHA testé.

resource "helm_release" "cert_manager" {
  name             = "cert-manager"
  namespace        = "cert-manager"
  create_namespace = true
  repository       = "https://charts.jetstack.io"
  chart            = "cert-manager"
  version          = var.cert_manager_version
  atomic           = true
  timeout          = 600

  set {
    name  = "crds.enabled"
    value = "true"
  }
}

# ClusterIssuer `letsencrypt` (défi HTTP-01 via Traefik), porté par un petit chart local : les CRD
# de cert-manager n'existent pas encore à la première planification, ce qui exclut une ressource
# `kubernetes_manifest`.
resource "helm_release" "cluster_issuer" {
  name      = "cluster-issuer"
  namespace = helm_release.cert_manager.namespace
  chart     = "${path.module}/charts/cluster-issuer"
  atomic    = true

  set {
    name  = "email"
    value = var.acme_email
  }
  set {
    name  = "server"
    value = var.acme_server
  }
}
