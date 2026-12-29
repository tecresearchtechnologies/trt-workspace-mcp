# Ubuntu 24.04 deployment

No deployment was performed during development. Follow the operator approval process before provisioning or changing any host.

1. Provision the VPS and install Node.js 22+, npm, Git, and Nginx by your approved process.
2. From the repository root, run `sudo ./deploy/bootstrap-ubuntu.sh`. It creates an unprivileged `trt-mcp` user and directories, installs the unit and helper scripts, and leaves the service disabled.
3. Configure `/etc/trt-workspace-mcp.env` with a unique random token, explicit roots, and only required GitHub credentials. Keep permissions at root:`trt-mcp` 0640. The bootstrap does not overwrite an existing env file; the `ExecStartPre` checker reports missing required keys but never modifies the file.
4. Configure the Nginx sample with actual host/certificate paths. Validate with `nginx -t`, then enable HTTPS. Keep Node bound to loopback.
5. Review the systemd unit and enable it with `sudo systemctl enable --now trt-workspace-mcp.service`.
6. Verify `curl --fail https://your-host/healthz` and a bearer-authenticated MCP handshake.

`/opt/trt-workspace-mcp/releases/<sha>-<run>-<attempt>` contains immutable releases; `current` selects the active release and `previous` retains the last active one. Deploy helper runs `npm ci --omit=dev`, restarts, checks health, and restores the former symlink on failure. Releases and workspaces are not automatically deleted.

Back up `/etc/trt-workspace-mcp.env` through the host's secret-management process and back up workspace data independently. Restoring a release is not a workspace/database backup. Use `sudo /usr/local/sbin/trt-workspace-mcp-rollback` to revert the application release.
