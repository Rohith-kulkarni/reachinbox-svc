import { ImapFlow } from "imapflow";
import dotenv from "dotenv";
import { bulkIndexEmails, Email, indexEmail } from "./indexer"; // Assuming these functions are correctly set up in your indexer
import { Server as IOServer } from "socket.io";

dotenv.config();

const IMAP_HOST = process.env.IMAP_HOST!;
const IMAP_PORT = Number(process.env.IMAP_PORT || 993);
const IMAP_SECURE = (process.env.IMAP_SECURE || "true") === "true";
const IMAP_USER = process.env.IMAP_USER_1!;
const IMAP_PASS = process.env.IMAP_PASS_1!;
const MAILBOX = process.env.IMAP_MAILBOX || "INBOX";
const LOOKBACK_DAYS = Number(process.env.FETCH_LOOKBACK_DAYS || 30);

// Define the mapping from IMAP folders to labels
const folderToLabel: Record<string, string> = {
  INBOX: "inbox",
  "[Gmail]/Spam": "spam",
  "[Gmail]/Sent Mail": "sent",
  "[Gmail]/Drafts": "draft",
  SPAM: "spam",
  SENT: "sent",
  DRAFTS: "draft",
};

function isWithinLookback(date: any) {
  const d = date instanceof Date ? date : new Date(date);
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - LOOKBACK_DAYS);
  return d >= cutoff;
}

export function createImapClient(io?: IOServer): {
  client: ImapFlow;
  start: () => Promise<void>;
  stop: () => Promise<void>;
} {
  const client = new ImapFlow({
    host: IMAP_HOST,
    port: IMAP_PORT,
    secure: IMAP_SECURE,
    auth: {
      user: IMAP_USER,
      pass: IMAP_PASS,
    },
  });

  const FETCH_BATCH = 50;
  const FOLDERS = [
    "INBOX",
    "[Gmail]/Spam",
    "[Gmail]/Sent Mail",
    "[Gmail]/Drafts",
  ];

  // Function to get the label for the folder
  function getLabelFromFolder(folder: string): string {
    return folderToLabel[folder.toUpperCase()] || "other";
  }

  // Function to parse the date into ISO format
  function parseEmailDate(rawDate: any): string {
    if (!rawDate) return new Date().toISOString();
    const dateObj = rawDate instanceof Date ? rawDate : new Date(rawDate);
    if (isNaN(dateObj.getTime())) return new Date().toISOString();
    return dateObj.toISOString();
  }

  async function fetchFolder(folder: string, retries = 3): Promise<Email[]> {
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        await client.mailboxOpen(folder);
        const mailbox = client.mailbox;
        if (!mailbox) {
          console.warn(`Mailbox ${folder} not available after mailboxOpen.`);
          continue;
        }

        const total = mailbox.exists;
        if (total === 0) {
          console.log(`No emails in folder ${folder}`);
          continue;
        }

        const startSeq = Math.max(1, total - 500);
        const seqRange = `${startSeq}:${total}`;
        const emails: Email[] = [];

        for await (const msg of client.fetch(seqRange, {
          envelope: true,
          source: true,
        })) {
          const envelope = msg.envelope;
          if (!envelope || !isWithinLookback(envelope.date)) continue;

          const email: Email = {
            subject: envelope.subject ?? "",
            sender: envelope.from?.[0]?.address ?? "",
            recipients: envelope.to?.map((t: any) => t.address) || [],
            date: parseEmailDate(envelope.date),
            body: msg.source?.toString() || "",
            messageId: msg.uid?.toString() || `${Date.now()}`,
            labels: [getLabelFromFolder(folder)], // Use the folder name to get the correct label
          };

          emails.push(email);

          if (emails.length >= FETCH_BATCH) {
            await bulkIndexEmails(emails.splice(0, FETCH_BATCH), "emails");
          }
        }

        if (emails.length > 0) {
          await bulkIndexEmails(emails.splice(0, emails.length), "emails");
        }

        console.log(`Fetched folder ${folder}`);
        return emails;
      } catch (err) {
        console.warn(
          `⚠️ Fetch failed for folder ${folder}, attempt ${attempt}:`,
          err
        );
        if (attempt < retries) await new Promise((r) => setTimeout(r, 5000));
      }
    }
    console.error(`Failed to fetch folder ${folder} after retries`);
    return [];
  }

  async function fetchInitial() {
    await client.connect();
    for (const folder of FOLDERS) {
      await fetchFolder(folder);
    }
    console.log("Initial fetch complete");
  }

  // Listen for new emails and index them with the correct label
  function attachRealtime() {
    client.on("exists", async (newCount) => {
      try {
        const seq = `${newCount}:${newCount}`;
        for await (const msg of client.fetch(seq, {
          envelope: true,
          source: true,
        })) {
          const envelope = msg.envelope;
          if (!envelope || !isWithinLookback(envelope.date)) return;

          const email: Email = {
            subject: envelope.subject ?? "",
            sender: envelope.from?.[0]?.address ?? "",
            recipients: envelope.to?.map((t: any) => t.address) || [],
            date: parseEmailDate(envelope.date),
            body: msg.source?.toString() || "",
            messageId: msg.uid?.toString() || `${Date.now()}`,
            labels: [getLabelFromFolder("INBOX")], // You can customize to detect folder dynamically
          };

          await indexEmail(email, "emails");
          if (io) io.emit("new_email", email);
          console.log("📩 Indexed new email:", email.subject);
        }
      } catch (err) {
        console.error("❌ Realtime fetch error:", err);
      }
    });
  }

  async function start() {
    await fetchInitial();
    attachRealtime();
    console.log("ℹ️ IMAP client started and listening for new messages");
  }

  async function stop() {
    try {
      await client.logout();
    } catch (e) {}
  }

  return { client, start, stop };
}
