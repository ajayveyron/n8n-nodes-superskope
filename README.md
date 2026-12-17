# n8n-nodes-superskope

This is an n8n community node for [SuperSkope](https://superskope.com), which runs a team's WhatsApp number: a shared inbox, tickets and automations.

With it, an n8n workflow can start when a WhatsApp message arrives, send WhatsApp messages, look up a phone number and create or list tickets.

[n8n](https://n8n.io/) is a [fair-code licensed](https://docs.n8n.io/n8n-community-license/) workflow automation platform.

- [What it does](#what-it-does)
- [Credentials and permissions](#credentials-and-permissions)
- [Install on self-hosted n8n](#install-on-self-hosted-n8n)
- [How sending works](#how-sending-works)
- [Develop and test](#develop-and-test)
- [Publish and get verified](#publish-and-get-verified)

## What it does

### SuperSkope Trigger

Starts a workflow the moment something happens. When you activate the workflow, the node subscribes to SuperSkope events for its webhook address. When you deactivate it, the subscription is removed.

| Option | Choices |
| --- | --- |
| Events | New Incoming Message, New Outgoing Message, Message Receipt, New Reaction, Message Edited, Message Deleted, Send Confirmed, Send Unconfirmed, Connection Changed, Joined Group, Left Group, Group Details Changed, Group Members Changed |
| Conversations | All, Only Direct Chats, Only Groups. Events that are not about one chat, like Connection Changed, always start the workflow. |

Each delivery becomes one item: the event as SuperSkope sent it, plus these flat fields for easy mapping:

`message_id`, `chat_id`, `chat_name`, `chat_number`, `is_group`, `from_me`, `sender_name`, `sender_number`, `text`, `sent_at` (ISO time).

Every delivery is signed. The node checks the signature against the secret it received when it subscribed, and refuses a delivery with a wrong signature or a timestamp more than five minutes off. A refused delivery gets a 401 answer and starts nothing.

### SuperSkope

| Resource | Operation | What it does |
| --- | --- | --- |
| Message | Send | Sends a text message, up to 4,000 characters, to a phone number with country code or to a chat ID |
| Ticket | Create | Creates a ticket in a chat, with optional description, priority and status |
| Ticket | Get Many | Lists tickets, filtered by status, priority or chat |
| Chat | Find by Phone Number | Checks whether a number is on WhatsApp and returns its chat ID. Returns nothing when it is not. |

The node can also be used as a tool by an n8n AI Agent.

## Credentials and permissions

Create an API key in SuperSkope under **API and MCP**, then **API keys**. Only owners can create keys, and each key is shown once.

In n8n, create a **SuperSkope API** credential with:

- **Workspace Address**: your SuperSkope address, like `acme.superskope.com`. You can also type just `acme`, or paste any page address from your workspace.
- **API Key**: the key you created.

n8n checks the credential by asking SuperSkope which permissions the key has. The key only works on its own number and the chats chosen for it, unless the owner gave it every conversation on the number.

Give the key only what your workflows use. The names below are the ones shown when creating a key.

| To use | Give the key |
| --- | --- |
| SuperSkope Trigger | Receive event notifications |
| Message text in trigger items | Also: Include message text in message events, and Read messages and attachments |
| Message: Send to a chat ID | Send messages and files, plus access to that chat |
| Message: Send to a phone number | Send messages and files, plus Start direct chats by phone number (or Read this number's contacts and verify phone numbers for chats the key already has) |
| Ticket: Create | Manage tickets, tasks and chat fields, plus access to the chat |
| Ticket: Get Many | Read tickets, tasks and chat fields |
| Chat: Find by Phone Number | Start direct chats by phone number, or Read this number's contacts and verify phone numbers |

Keys expire, 90 days after creation by default. When a key expires or is revoked, SuperSkope removes its event subscriptions and the trigger stops. Create a new key, update the credential and activate the workflow again.

## Install on self-hosted n8n

### After the package is on npm

1. In n8n, open **Settings**, then **Community Nodes**, then **Install**.
2. Enter `n8n-nodes-superskope` and confirm.
3. Add a **SuperSkope** or **SuperSkope Trigger** node to a workflow and create the credential.

See n8n's [installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) for details and for queue mode.

### Before it is on npm

Build a package file and install it by hand:

```sh
npm install
npm run build
npm pack                      # makes n8n-nodes-superskope-0.1.0.tgz
cd ~/.n8n/nodes               # create it if it does not exist
npm install /path/to/n8n-nodes-superskope-0.1.0.tgz
```

Restart n8n. See n8n's [manual installation guide](https://docs.n8n.io/integrations/community-nodes/installation/manual-install/).

### The trigger needs a public https address

SuperSkope only sends events to a public https address on port 443, without a query string, whose host name points to public IPv4 addresses. An n8n that is only reachable as `http://localhost:5678` cannot receive events. Put n8n behind a domain with https (a reverse proxy or a tunnel) and set `WEBHOOK_URL` to that address. See n8n's [webhook URL guide](https://docs.n8n.io/hosting/configuration/configuration-examples/webhook-url/).

The test address (used by **Listen for test event**) and the production address each get their own subscription, so testing never disturbs a live workflow. A key can hold up to 20 subscriptions.

## How sending works

- **To a chat ID** (like `919812345678@c.us` or `120363000000000000@g.us`): the message goes to that chat.
- **To a phone number**: the node first checks the number. If it is not on WhatsApp, the node stops with a clear error and sends nothing. If the person has written to this number before and the key can use that chat, the message goes there. Otherwise the node starts the chat by phone number. If the key cannot use the existing chat, it falls back to starting the chat.
- **Drafted**: if the chat is in review mode, SuperSkope saves the message as a draft for a teammate to approve. The node returns it with `state: drafted`. Nothing was sent yet.
- **Unconfirmed**: if WhatsApp does not confirm a message, or SuperSkope does not answer at all, the node stops with an error that says to check the chat before sending again and gives the request ID. The node never sends the same message twice on its own. Leave n8n's **Retry On Fail** setting off for send and create steps, because a retry is a new message.

Every send and ticket uses a new random `Idempotency-Key`, so separate runs never replay each other.

## Develop and test

You need Node.js 22 or later. Run everything inside this folder.

```sh
npm install      # dev tools only, the package has no runtime dependencies
npm run build    # compiles to dist/ and copies the icons
npm run lint     # n8n's community node lint, in strict mode
npm test         # builds, then runs the unit tests offline
npm run scan     # n8n's community package scanner against this folder
npm run dev      # starts a local n8n with these nodes loaded
```

The tests use Node's built-in test runner. They fake the SuperSkope API and never touch the network. They cover the workspace address rule, signature checks, subscribing and unsubscribing, the Conversations filter, every send path, ticket and chat operations and error messages.

## Publish and get verified

Not done yet. When the owner approves:

1. **Public source.** n8n verification needs a public GitHub repository, and npm provenance only works from public repositories. Move this folder into its own public repository, ideally under an official SuperSkope GitHub organisation, and update `repository` in `package.json`.
2. **Publish workflow.** Add n8n's starter [publish workflow](https://github.com/n8n-io/n8n-nodes-starter/blob/master/.github/workflows/publish.yml) as `.github/workflows/publish.yml`. Since 1 May 2026 n8n only accepts verified nodes published from GitHub Actions with a provenance statement, never from a laptop.
3. **npm trusted publishing.** On npmjs.com, open the package settings, then **Publish access**, then **Trusted Publishers**, and add the GitHub repository with workflow `publish.yml`. No npm token is stored.
4. **Release.** Run `npm run release`. It lints, builds, bumps the version, updates the changelog, tags and pushes, and the workflow publishes to npm.
5. **Scan the published package.** Run `npx @n8n/scan-community-package n8n-nodes-superskope`. It must pass, including the provenance check.
6. **Submit.** Sign in to the [n8n Creator Portal](https://creators.n8n.io/nodes) and submit the package. Tick **I am an official representative of this integration**. The `superskope.com` author email helps n8n confirm the node is official, and so would publishing as `@superskope/n8n-nodes-superskope` from an official GitHub organisation. Reviews take up to four weeks.

Requirements n8n checks: MIT licence, no runtime dependencies, TypeScript, English only, no environment variables or file access, README with setup steps, and the [UX guidelines](https://docs.n8n.io/integrations/creating-nodes/build/reference/ux-guidelines/). See n8n's [submission guide](https://docs.n8n.io/integrations/creating-nodes/deploy/submit-community-nodes/).

## Resources

- [SuperSkope API keys and permissions](https://docs.superskope.com/developers/authentication)
- [SuperSkope events](https://docs.superskope.com/developers/events)
- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)

## Version history

- 0.1.0: first version. Trigger for SuperSkope events, Message: Send, Ticket: Create and Get Many, Chat: Find by Phone Number.
