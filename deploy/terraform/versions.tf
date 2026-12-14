terraform {
  required_version = ">= 1.10"

  required_providers {
    helm = {
      source  = "hashicorp/helm"
      version = "~> 2.17"
    }
  }

  # État distant verrouillé (stockage objet compatible S3, ex. Scaleway). Jamais commité :
  # le bucket, le endpoint et les identifiants viennent de `-backend-config` et de l'environnement
  # (voir docs/exploitation/terraform.md).
  backend "s3" {
    key                         = "epickem/production.tfstate"
    use_lockfile                = true
    skip_credentials_validation = true
    skip_region_validation      = true
    skip_requesting_account_id  = true
    skip_metadata_api_check     = true
    skip_s3_checksum            = true
  }
}

# Le kubeconfig est lu depuis KUBE_CONFIG_PATH (le CI y écrit le secret KUBECONFIG, derrière le
# tunnel SSH vers 127.0.0.1:6443). Aucun identifiant n'est écrit dans le code.
provider "helm" {}
