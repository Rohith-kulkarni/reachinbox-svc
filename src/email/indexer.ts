
import { Client, errors } from "@elastic/elasticsearch";
import dotenv from "dotenv";

dotenv.config();

export const esClient = new Client({
  node: process.env.ELASTIC_URL || "http://localhost:9200", 
  auth: {
    username: process.env.ELASTIC_USERNAME || "elastic",
    password: process.env.ELASTIC_PASSWORD || "changeme",
  },
  tls: {
    rejectUnauthorized: false, 
  },
  sniffOnStart: false, 
  sniffInterval: false,
  requestTimeout: 60000, 
  maxRetries: 3, // Retry on network errors
});

// --- Email interface ---
export interface Email {
  subject: string;
  sender: string;
  recipients: string[];
  body: string;
  labels?: string[];
  date: string;
  messageId: string;
}

// --- Create index with mapping ---
export async function createEmailIndex(): Promise<void> {
  const exists = await esClient.indices.exists({ index: "emails" });
  if (!exists) {
    await esClient.indices.create({
      index: "emails",
      mappings: {
        properties: {
          subject: { type: "text" },
          sender: { type: "keyword" },
          recipients: { type: "keyword" },
          body: { type: "text" },
          labels: { type: "keyword" },
          date: { type: "date" },
          messageId: { type: "keyword" },
        },
      },
    });
    console.log("✅ Emails index created!");
  } else {
    console.log("ℹ️ Emails index already exists");
  }
}

// --- Stable bulk indexing with retry ---
export async function bulkIndexEmails(
  emails: Email[],
  index: string = "emails",
  attempt: number = 0
): Promise<void> {
  if (!emails.length) return;

  const body = emails.flatMap((email) => [
    { index: { _index: index, _id: email.messageId } },
    email,
  ]);

  try {
    const response = await esClient.bulk({ refresh: true, body });

    if (response.errors) {
      console.warn(" Some emails failed to index. Checking items...");
      response.items?.forEach((item, i) => {
        const error = (item as any).index?.error;
        if (error) {
          console.error(`Failed to index email ${emails[i].messageId}:`, error);
        }
      });
    } else {
      console.log(`Indexed ${emails.length} emails into '${index}'`);
    }
  } catch (err: any) {
    if (err instanceof errors.ConnectionError && attempt < 3) {
      console.warn(
        `Connection error during bulk indexing. Retrying attempt ${
          attempt + 1
        }...`
      );
      await new Promise((r) => setTimeout(r, 3000)); // Wait 3s before retry
      return bulkIndexEmails(emails, index, attempt + 1);
    } else {
      console.error("Bulk indexing failed:", err);
    }
  }
}

// --- Single email indexing ---
export async function indexEmail(email: Email, index: string = "emails") {
  try {
    await esClient.index({
      index,
      id: email.messageId,
      document: email,
      refresh: true,
    });
    console.log(`Indexed single email: ${email.subject}`);
  } catch (err) {
    console.error("Failed to index single email:", err);
  }
}

// --- Search emails ---
export async function searchEmails(
  query: string,
  label?: string
): Promise<Email[]> {
  try {
    const result = await esClient.search({
      index: "emails",
      query: {
        bool: {
          must: [
            {
              multi_match: {
                query,
                fields: ["subject", "body", "sender"],
              },
            },
          ],
          filter: label ? [{ term: { labels: label } }] : [],
        },
      },
    });

    return (result.hits.hits as Array<{ _source?: Email }>).map(
      (hit) => hit._source as Email
    );
  } catch (err) {
    console.error("Search failed:", err);
    return [];
  }
}

// --- Health check ---
export const initElastic = async () => {
  try {
    const health = await esClient.cluster.health();
    console.log("Elasticsearch cluster status:", health.status);
  } catch (err) {
    console.error("Failed to connect to Elasticsearch:", err);
  }
};

