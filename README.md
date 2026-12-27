# Callora

An AI receptionist for appointment businesses. It answers a missed call, books a free slot in Google Calendar, logs the call in Google Sheets and emails the owner.

The example shop is a made-up salon in Tamil Nadu, India. You can change it to your own.

[![Watch the demo: a real phone call on the left, and the booking being made on the right](docs/demo.png)](https://github.com/paven13/callora/raw/main/docs/callora-demo.mp4)

**[Download the 96-second demo (2.5 MB)](https://github.com/paven13/callora/raw/main/docs/callora-demo.mp4)** (with sound). It is a real test call. A short wait and the phone number are cut out, and the other customers shown are made up.

## What it does

- Answers questions about opening hours, prices, services and the address.
- Checks the calendar, offers free times and books after the caller says yes.
- Counts stylists, so two people can be booked at once if two stylists work.
- Refuses closed days, past times and slots that are already full.
- Takes a message for anything it cannot do, and puts a call-back in the calendar.
- Logs each call as one row in Google Sheets, with the transcript.

It cannot change or cancel a booking, transfer a call or send WhatsApp messages.

## How it works

```mermaid
flowchart LR
    P[Missed phone call] -->|call forwarding| V[Sarvam voice agent]
    V -->|tools| C[connector on Vercel]
    C --> A[Google Apps Script]
    A --> D[Calendar, Sheets and email]
```

1. The voice AI talks to the caller. It never touches the calendar directly.
2. When it needs a free time or a booking, it calls a tool.
3. The Apps Script checks the request again and does the work. The AI may say "booked" only after the script answers `ok: true`.

The connector exists because Apps Script answers with a redirect, which Sarvam does not follow. It also turns Sarvam's transcript into plain text. It stores nothing.

## Download

You need:

- [Node.js](https://nodejs.org) 22 or newer
- a Google account
- a [Vercel](https://vercel.com) account for the connector
- a [Sarvam](https://www.sarvam.ai) account for the voice and the phone number

Sarvam is a paid service. Check its current prices and free credits before you start.

```bash
git clone https://github.com/paven13/callora.git
cd callora
```

Without Git, click **Code > Download ZIP** on GitHub and unzip it.

## Step 1: Set up Google

1. Open `apps-script/Code.gs` and change the shop's details at the top: name, address, hours, closed day, staff, services and prices.
2. Create a project at [script.google.com](https://script.google.com) and paste all of `Code.gs` into it.
3. In **Project Settings**, set the time zone to India (Kolkata).
4. Choose the function `setup` and click **Run**. Allow the permissions. This creates a calendar called "Salon Demo" and a sheet called "Salon Demo - Calls".
5. Click **Deploy > New deployment > Web app**. Set **Execute as** to **Me** and **Who has access** to **Anyone**. Copy the web app address, which ends in `/exec`.

"Anyone" is needed so that the connector can reach the script. The script still refuses every request without the right key.

## Step 2: Lock the script with a secret key

Do this **straight after deploying**. The script accepts the first key it receives, so do not leave a gap.

1. Copy `.env.example` to a new file named `.env` and fill in `SCRIPT_URL`.
2. Make a secret key and put it in `.env` as `SCRIPT_KEY`:

   ```bash
   node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
   ```

3. Lock the script to your key and check that it answers:

   ```bash
   node connector/test.mjs
   ```

   It should end with "Connector checks passed". To change the key later, delete the `KEY` script property in the Apps Script **Project Settings**, then repeat this step.

## Step 3: Publish the connector

```bash
cd connector
npx vercel@latest deploy --prod
cd ..
```

Put its address in `.env` as `CONNECTOR_URL`, then check it with `node connector/live.mjs`. The lines marked "right key" should show free times.

## Step 4: Create the Sarvam agent

1. Create a voice agent in Sarvam. Paste in the greeting and instructions from `sarvam/instructions.md`. For Tamil and English, use `sarvam/instructions-tamil-english.md`.
2. Change the shop's details there too. They must match `Code.gs`.
3. Save your `SCRIPT_KEY` as a secret in Sarvam.
4. Add the four API tools below. Each one is a `POST` to `CONNECTOR_URL/api/DEPLOYMENT_ID`, with that secret as a Bearer token. The deployment ID is the part of `SCRIPT_URL` between `/s/` and `/exec`.

| Tool | When it runs | Fixed field | The AI fills in | Filled from Sarvam's variables |
|---|---|---|---|---|
| `check_slots` | During the call | `action`: `check` | `service`, `date` | |
| `book_appointment` | During the call | `action`: `book` | `service`, `date`, `time`, `name`, `phone` | `callId`: Interaction ID, `callerPhone`: User identifier |
| `take_message` | During the call | `action`: `message` | `name`, `phone`, `reason`, `date`, `time` | `callId`: Interaction ID, `callerPhone`: User identifier |
| `save_call` | When the call ends | `action`: `log` | | `callId`: Interaction ID, `seconds`: Call length in seconds, `transcript`: Call transcript |

Dates are `YYYY-MM-DD` and times are 24-hour `HH:MM`. For the first three tools, give the AI the `result` field of the answer.

5. Try the agent with Sarvam's own **Test agent** button.

## Step 5: Connect the phone

1. Rent a number in Sarvam and connect the agent to it. This costs money.
2. On the shop's phone, forward **unanswered** calls to the rented number. The setting is usually in the phone app under call forwarding. It differs between phones and mobile networks.
3. Call the shop's number from another phone and do not answer. The AI should pick up.

## Change the shop later

1. Edit the top of `Code.gs` and paste it into your Apps Script project.
2. Click **Deploy > Manage deployments > Edit**, choose **New version** and click **Deploy**. The address stays the same.
3. Make the same change in the Sarvam agent's instructions and tools.

For a holiday, add an all-day event to the "Salon Demo" calendar. The AI will not book that day.

## Files

| Path | What it is |
|---|---|
| `apps-script/Code.gs` | Shop details, booking rules, Calendar, Sheets and email |
| `connector/` | The small service between Sarvam and Apps Script |
| `docs/` | The demo video and its picture |
| `sarvam/` | Greeting and instructions for the phone agent |
| `test.mjs` | Checks the booking rules, with no account needed |
| `connector/test.mjs` | Checks the connector. Needs a filled-in `.env` and only reads free times |

Run the main checks with `node test.mjs`.

## Privacy and limits

- **Never share `.env`.** It holds your keys, and Git is set to ignore it.
- Callora saves callers' names, numbers and transcripts. Tell callers, and follow the privacy law where you live.
- If Google cannot be reached during a call, nothing is booked and the AI says so. That call may be missing from the sheet, but it is in Sarvam's call log.
- The time zone (India), 10-digit phone numbers and prices in rupees are fixed in the code.
- Booking with "the number I am calling from" has not been tested on a real call yet.
- This is a demo. Check the terms of Sarvam, Vercel and Google before you use it for a paying business.
