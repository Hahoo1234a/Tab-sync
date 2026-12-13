# Privacy Policy for LAN Tab Sync

**Last Updated:** December 13, 2026

## Overview
LAN Tab Sync is a self-hosted browser extension designed to sync open tabs between your own desktop browsers over a local network. This privacy policy outlines how the extension handles your data.

## Data Collection and Transmission
**LAN Tab Sync does not collect, transmit, or store any of your data on external servers.** 

- **No Telemetry:** The extension does not send usage statistics, crash reports, or analytics to the developer or any third-party service.
- **No Cloud Sync:** Tab data (URLs and titles) is never sent to the internet. It is exclusively transmitted over your local area network (LAN) to a Python server that you host and control on your own machine.
- **Local Storage Only:** The extension uses the browser's local `chrome.storage.local` API solely to remember your configured local server IP address and authentication token.

## Why Broad Host Permissions Are Required
The extension requests the `http://*/*` and `https://*/*` host permissions. This is strictly necessary for the following reason:

Because the extension is designed to connect to a user-hosted local server, the server's IP address can vary (e.g., `192.168.1.100`, `10.0.0.5`, or `localhost`). The browser requires broad host permissions to allow the extension to communicate with whichever local IP address you configure in the settings. **The extension does not use these permissions to access, read, or modify any external websites.**

## Data Handled by the Extension
When you use the "Sync Up" feature, the extension reads the URLs and titles of the tabs currently open in your active browser window. This data is:
1. Sent exclusively to the local server IP address you have configured.
2. Stored locally on your machine in a `tabs.json` file managed by the server.
3. Never exposed to the public internet(unless configured so by user).

## Third-Party Services
LAN Tab Sync does not integrate with, share data with, or rely on any third-party services, APIs, or analytics platforms.

## Changes to This Policy
If this privacy policy is updated, the changes will be reflected in this file within the repository. Significant changes will be noted in the extension's release notes.

## Contact
If you have questions regarding this privacy policy or the extension's data practices, please open an issue on the [GitHub Repository](https://github.com/YourUsername/lan-tab-sync).
