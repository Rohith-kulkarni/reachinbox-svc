import express from "express";
import { esClient, initElastic } from "./config/elastic";
import { createImapClient } from "./email/imapService";
import cors from "cors";

const app = express();
app.use(express.json());
app.use(cors());

app.get("/", (req, res) => res.send("Onebox API running"));
app.post("/emails/fetch", async (req, res) => {
  try {
    const { start } = createImapClient();
    await start()
    console.log("Emails fetched via API");
    res.status(200).send({ message: "Emails fetched successfully" });
  } catch (err) {
    res.status(500).send({ error: "Failed to fetch emails", details: err });
  }
});

app.get("/inbox", async (req, res) => {
  console.log("Fetching inbox emails");
  try {
    const result = await esClient.search({
      index: "emails",
      query: {
        term: {
          "labels.keyword": "inbox",
        },
      },
      size: 150,
      sort: [{ date: { order: "desc" } }],
    });
    const emails = result.hits.hits.map((hit) => hit._source);
    res.status(200).json(emails);
    console.log(emails);
  } catch (err) {
    res
      .status(500)
      .send({ error: "Failed to retrieve inbox emails", details: err });
  }
});

app.listen(4000, async () => {
  console.log("Server started on http://localhost:4000");
  await initElastic();
});
