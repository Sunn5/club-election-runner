# Club Election Runner

A simple web app for running a club leadership election with QR-code voting, live results, tie-break support, and result export.

## Quick Start

1. Install Node.js 18 or newer.
2. Open this folder in a terminal.
3. Run:

```powershell
node server.js
```

4. Open:

```text
http://localhost:8787
```

On Windows, you can also double-click `Start Election.cmd`.

## Change Club Info

In the operator screen, open `Branding > Club Details`.

You can change:

- Club name
- Election title
- Season

Click `Save Club Details`.

To change the startup defaults, edit `election.config.json`.

## Create The Flow

In the operator screen, open `Input > Flowchart`.

Use this simple format:

```text
President: Alex Kim, Jordan Lee
Vice President: Casey Park, Riley Singh
Treasurer: Morgan Chen
```

One position per line. Put candidates after the colon, separated by commas.

### ChatGPT Prompt

Paste this into ChatGPT:

```text
Create a club election flow.

Output only plain text. No markdown, bullets, numbering, explanations, or code fence.

Use this exact format:
Position Name: Candidate One, Candidate Two, Candidate Three

Rules:
- One position per line.
- Keep positions in this voting order:
[paste position order here]
- Preserve candidate names exactly.
- If a candidate can run for more than one position, include them on every position they can run for.
- Do not remove winners from later positions. The app does that automatically.

Candidates:
[paste candidate names and eligible positions here]
```

Copy ChatGPT's answer into `Input > Flowchart`, then click `Apply Flowchart`.

## Run The Election

1. Click `Open Voting QR`.
2. Voters scan the QR and submit one vote.
3. Click `Close Voting`.
4. Select the winner.
5. Click `Confirm Winner and Advance`.
6. Repeat for each position.

If there is a tie, use the built-in 2-minute Q&A timer, then open a tie-break QR.

## Q&A

### Are votes saved forever?

No. Votes are stored in memory. Restarting the server resets the election.

### Can voters see live results?

No. Public voter pages only receive the active ballot. Operator results require the operator key if `ADMIN_KEY` is set.

### Can one person vote twice?

The voter page blocks repeat voting on the same device for the same QR token. For a stricter election, use check-in rules outside the app.

### What happens when someone wins an earlier position?

After you confirm the winner, that person is automatically removed from later ballots.

### How do ties work?

Close voting first. If the top result is tied, the app shows a 2-minute Q&A option. After Q&A, open the tie-break QR.

### How do off-network voters join?

Run the app, start `Start Public Tunnel.cmd`, copy the public `https://...` URL, paste it into `Connection > Public voting URL`, then open a new QR.

### What if the tunnel goes down?

The public tunnel may give you a new link about every 10 minutes. If the link changes or stops working, start `Start Public Tunnel.cmd` again.

Copy the new public `https://...` URL, paste it into `Connection > Public voting URL`, click `Use Public URL`, then reopen the current round with a new QR.

Votes already received by the app stay in the current round as long as the election server is still running.

### How do I export results?

Click `Export Results` on the operator screen.

## Checks

After code edits, run:

```powershell
node --check server.js
node --check app.js
```
