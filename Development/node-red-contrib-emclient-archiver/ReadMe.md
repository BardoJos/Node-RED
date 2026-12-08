# Node-RED eM Client Archiver

A Node-RED custom node for exporting emails from the eM Client local database to an archive as standard `.eml` files.

## Features

- Exports emails directly from the eM Client local database.
- Preserves the original folder structure.
- Creates standard `.eml` files.
- Supports HTML email content and MIME attachments.
- Preserves inline images and attachments, including DOCX, XLSX, PNG and other file types.
- Supports incremental exports: previously exported messages are skipped.
- Can run automatically at configurable intervals using Node-RED Inject nodes.
- Maintains an export state file to track processed messages.
- Writes log information for monitoring and troubleshooting.
- Opens the eM Client SQLite databases in read-only mode.

## Requirements

- Windows
- Node.js 18 or later
- Node-RED
- eM Client 11
- Access to the eM Client Local Folders database
- Write access to the archive destination

## Installation

### Option 1: Install manually

1. Copy the `node-red-contrib-emclient-archiver` folder into your Node-RED user directory:

   ```text
   %USERPROFILE%\.node-red\node_modules\
   ```

2. Open a command prompt in the package directory.

3. Install the dependencies:

   ```cmd
   npm install
   ```

4. Restart Node-RED.

### Option 2: Install using npm

If the package is available through an npm registry, install it from your Node-RED user directory:

```cmd
npm install node-red-contrib-emclient-archiver
```

Restart Node-RED after installation.

## Configuration

Add the **eM Client Archiver** node to your Node-RED flow.

Configure the following properties:

| Setting | Description |
|---|---|
| Source directory | Location of the eM Client Local Folders database |
| Destination directory | Directory where exported EML files will be stored |
| Working directory | Location for the state and log files |
| Mode | Export mode |
| Limit | Optional maximum number of messages per run |

Example configuration:

```text
Source:
x:\eM Client\Local Folders

Destination:
x:\eM Client Archief

Working directory:
x:\Temp
```

Adjust these paths to match your environment.

## Outputs

Output 1:
- Dashboard JSON

Output 2:
- Processed data

Output 3:
- Commands and errors

## Running the exporter

The archiver node is triggered by an incoming Node-RED message.

For an initial export, connect an Inject node and trigger the archiver manually.

For automatic operation, configure an Inject node to repeat at your preferred interval.

For example, an interval of five minutes:

```text
Inject node
    |
    v
eM Client Archiver
    |
    v
Debug node
```

The exporter checks the database and processes messages that have not yet been exported.

## Archive structure

The exporter recreates the eM Client folder structure in the destination directory.

Messages are stored as individual `.eml` files.

The filename includes a date/time component based on the message date and a message identifier to help avoid filename collisions.

## State and logging

The working directory contains the following files:

| File | Purpose |
|---|---|
| `emclient_state.json` | Tracks messages that have already been exported |
| `emclient_archiver.log` | Records export activity and errors |

Do not delete the state file during normal operation. Deleting it may cause previously exported messages to be exported again.

## Network destination

When using a NAS or Windows network share, make sure that the Windows account running Node-RED has:

- Read access to the eM Client database directory.
- Write access to the archive destination.
- Permission to create folders and files on the network share.

If Node-RED runs as a Windows service, verify the permissions of the service account. A network share that is accessible from your interactive Windows session may not be accessible to the service.

Use a UNC path instead of a mapped network drive.

## Data integrity and attachments

The exporter reconstructs MIME messages from the eM Client database.

The exported EML files can be imported into an email client. Tests have confirmed that DOCX, XLSX and PNG attachments can be opened after importing the exported EML files.

For additional verification, compare important exported attachments with their original files, preferably using a SHA-256 checksum.

## Troubleshooting

### Node does not appear in Node-RED

- Check that the package is installed in the correct Node-RED user directory.
- Check the Node-RED startup log for installation errors.
- Restart Node-RED.

### Database cannot be opened

- Verify the source directory.
- Check that the Node-RED process has read permissions.
- Make sure the database files are accessible.

### NAS destination cannot be accessed

- Verify the UNC path.
- Check the Windows account running Node-RED.
- Verify write permissions on the NAS.

### Messages are not exported again

The state file tracks previously exported messages. This is expected behaviour for incremental exports.

## Important notes

- The exporter reads the eM Client databases in read-only mode.
- Do not modify the original eM Client database files.
- Keep the state and log files in the configured working directory.
- Test the exporter with a small number of messages before starting a complete archive.
- Keep a separate backup of the archive destination.

## Package structure

```text
node-red-contrib-emclient-archiver/
├── emclient-archiver.html
├── emclient-archiver.js
├── package.json
├── readme.md
└── lib/
    └── archiver.js
```

## License

See the `package.json` file for the package license.