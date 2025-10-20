import { Client } from "@elastic/elasticsearch";
import dotenv from "dotenv";
dotenv.config();

export async function indexMail(email: any, p0: string) {
  await esClient.index({
    index: "emails",
    document: email,
  });
}

export async function searchEmails(query: string) {
  const result = await esClient.search({
    index: "emails",
    query: {
      multi_match: {
        query: query,
        fields: ["subject", "from", "body"],
      },
    },
  });
  return result.hits.hits.map((hit) => hit._source);
}

export const esClient = new Client({
  node: process.env.ELASTIC_URL || "https://localhost:9200",
  auth: {
    username: process.env.ELASTIC_USERNAME || "elastic",
    password: process.env.ELASTIC_PASSWORD || "ZPI8sRZFoyJWpt2HKO7H",
  },
  tls: {
    rejectUnauthorized: false, // ⚠️ disables SSL verification
  },
  sniffOnStart: false, 
  sniffInterval: false,
  requestTimeout: 60000,
});

export const initElastic = async () => {
  const health = await esClient.cluster.health();
  console.log("✅ Elasticsearch status:", health.status);
};
