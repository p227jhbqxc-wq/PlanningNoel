// Fonction Netlify : lit et écrit le planning partagé dans Netlify Blobs.
// GET  -> renvoie tout le planning { slots, extras }
// POST -> applique une action (setSlot, delSlot, addExtra, delExtra, setQty)
import { getStore } from "@netlify/blobs";

const KEY = "planning";
const PEOPLE = ["Gilles", "Béatrice", "Nolwenn", "Maxime", "Dina", "Margaux", "Benjamin"];
const COURSES = ["entree", "plat", "dessert"];

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const norm = s => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const keyOf = r => norm((r.n || "").trim()) + "|" + norm((r.u || "").trim());
const validSlotId = id => /^s[1-6]-(entree|plat|dessert)$/.test(id);
const cleanStr = (v, max) => String(v ?? "").slice(0, max);

export default async (req) => {
  const store = getStore("planning");
  let data = (await store.get(KEY, { type: "json" })) || { slots: {}, extras: {} };

  if (req.method === "GET") return json(data);
  if (req.method !== "POST") return json({ error: "méthode non permise" }, 405);

  const b = await req.json().catch(() => null);
  if (!b || !PEOPLE.includes(b.by)) return json({ error: "personne inconnue" }, 400);
  const me = b.by;

  switch (b.action) {
    case "setSlot": {
      if (!validSlotId(b.id)) return json({ error: "créneau invalide" }, 400);
      const cur = data.slots[b.id];
      if (cur && cur.by !== me) return json({ error: "pris", by: cur.by }, 409);
      const d = b.doc || {};
      data.slots[b.id] = {
        slot: Number(d.slot), course: COURSES.includes(d.course) ? d.course : "plat", by: me,
        name: cleanStr(d.name, 200), mode: d.mode === "libre" ? "libre" : "recette",
        lien: cleanStr(d.lien, 300),
        ing: (Array.isArray(d.ing) ? d.ing : []).slice(0, 60).map(r => ({
          q: cleanStr(r.q, 20), u: cleanStr(r.u, 20), n: cleanStr(r.n, 120)
        })),
        at: new Date().toISOString()
      };
      break;
    }
    case "delSlot": {
      const cur = data.slots[b.id];
      if (cur && cur.by === me) delete data.slots[b.id];
      break;
    }
    case "addExtra": {
      const name = cleanStr(b.name, 120).trim();
      if (!name) return json({ error: "article vide" }, 400);
      const id = crypto.randomUUID();
      data.extras[id] = { name, q: cleanStr(b.q, 20), u: cleanStr(b.u, 20), by: me, at: new Date().toISOString() };
      break;
    }
    case "delExtra": {
      const x = data.extras[b.id];
      if (x && x.by === me) delete data.extras[b.id];
      break;
    }
    case "setQty": {
      const key = String(b.key || "");
      const q = cleanStr(b.q, 20);
      for (const id of Object.keys(data.slots)) {
        const d = data.slots[id];
        if (d.by !== me) continue;
        d.ing.forEach(r => { if (keyOf(r) === key) r.q = q; });
      }
      for (const id of Object.keys(data.extras)) {
        const x = data.extras[id];
        if (x.by !== me) continue;
        if (keyOf({ n: x.name, u: x.u }) === key) x.q = q;
      }
      break;
    }
    default:
      return json({ error: "action inconnue" }, 400);
  }

  await store.setJSON(KEY, data);
  return json(data);
};
