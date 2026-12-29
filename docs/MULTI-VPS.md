# One VPS per repository

The deployment workflow in this repository targets exactly one VPS, configured by its `production` Environment Secrets. It has no matrix or multi-target selector.

To deploy to another VPS, clone or fork the repository and configure that repository's own `production` Environment, required reviewers, Secrets, DNS, TLS certificate, and host bootstrap. Do not place multiple VPS credentials in one workflow run.

See [Docker deployment](DEPLOYMENT.md) for the exact requirements and safety boundaries.
