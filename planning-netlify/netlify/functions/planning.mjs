// Fonction Netlify : planning partagé, un document Netlify Blobs par élément.
//   slot:<id>   -> une proposition (id = "s1-plat", etc.)
//   extra:<uuid> -> un article en plus
// Les écritures sont conditionnelles (onlyIfNew / onlyIfMatch) : deux personnes
// qui agissent en même temps ne s'écrasent plus.
// GET  -> renvoie tout le planning { slots, extras }
// POST -> applique une action (setSlot, delSlot, addExtra, delExtra, setQty)
import { getStore } from "@netlify/blobs";

const PEOPLE = ["Gilles", "Béatrice", "Nolwenn", "Maxime", "Dina", "Margaux", "Benjamin"];
const COURSES = ["entree", "plat", "dessert"];
const SLOT_RE = /^s[1-6]-(entree|plat|dessert)$/;
const READ = { type: "json", consistency: "strong" };

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const norm = s => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const keyOf = r => norm((r.n || "").trim()) + "|" + norm((r.u || "").trim());
const cleanStr = (v, max) => String(v ?? "").slice(0, max);

// Lit tout le planning
async function loadAll(s) {
  const slots = {}, extras = {};
  const slotKeys = await s.list({ prefix: "slot:" });
  const extraKeys = await s.list({ prefix: "extra:" });
  await Promise.all([
    ...slotKeys.blobs.map(async b => {
      const d = await s.get(b.key, READ);
      if (d) slots[b.key.slice("slot:".length)] = d;
    }),
    ...extraKeys.blobs.map(async b => {
      const d = await s.get(b.key, READ);
      if (d) extras[b.key.slice("extra:".length)] = d;
    })
  ]);
  return { slots, extras };
}

// Modifie un élément seulement s'il appartient à la personne qui agit.
// Réessaie si quelqu'un l'a modifié entre-temps.
async function updateOwn(s, key, me, fn) {
  for (let i = 0; i < 3; i++) {
    const cur = await s.getWithMetadata(key, READ);
    if (!cur || !cur.data || cur.data.by !== me) return false;
    const next = fn(structuredClone(cur.data));
    const r = await s.setJSON(key, next, { onlyIfMatch: cur.etag });
    if (r.modified) return true;
  }
  return false;
}

export default async (req) => {
  const s = getStore("planning");

  if (req.method === "GET") return json(await loadAll(s));
  if (req.method !== "POST") return json({ error: "méthode non permise" }, 405);

  const b = await req.json().catch(() => null);
  if (!b || !PEOPLE.includes(b.by)) return json({ error: "personne inconnue" }, 400);
  const me = b.by;

  switch (b.action) {
    case "setSlot": {
      if (!SLOT_RE.test(b.id || "")) return json({ error: "créneau invalide" }, 400);
      const key = "slot:" + b.id;
      const d = b.doc || {};
      const doc = {
        slot: Number(d.slot), course: COURSES.includes(d.course) ? d.course : "plat", by: me,
        name: cleanStr(d.name, 200), mode: d.mode === "libre" ? "libre" : "recette",
        lien: cleanStr(d.lien, 300),
        ing: (Array.isArray(d.ing) ? d.ing : []).slice(0, 60).map(r => ({
          q: cleanStr(r.q, 20), u: cleanStr(r.u, 20), n: cleanStr(r.n, 120)
        })),
        at: new Date().toISOString()
      };
      const cur = await s.getWithMetadata(key, READ);
      if (cur && cur.data && cur.data.by !== me) return json({ error: "pris", by: cur.data.by }, 409);
      // Création seulement si le créneau est toujours libre, modification seulement si l'empreinte n'a pas changé
      const r = await s.setJSON(key, doc, cur ? { onlyIfMatch: cur.etag } : { onlyIfNew: true });
      if (!r.modified) {
        const now = await s.get(key, READ);
        return json({ error: "pris", by: now ? now.by : "" }, 409);
      }
      break;
    }
    case "delSlot": {
      if (!SLOT_RE.test(b.id || "")) return json({ error: "créneau invalide" }, 400);
      const key = "slot:" + b.id;
      const cur = await s.get(key, READ);
      if (cur && cur.by === me) await s.delete(key);
      break;
    }
    case "addExtra": {
      const name = cleanStr(b.name, 120).trim();
      if (!name) return json({ error: "article vide" }, 400);
      await s.setJSON("extra:" + crypto.randomUUID(), {
        name, q: cleanStr(b.q, 20), u: cleanStr(b.u, 20), by: me, at: new Date().toISOString()
      }, { onlyIfNew: true });
      break;
    }
    case "delExtra": {
      const key = "extra:" + cleanStr(b.id, 60);
      const cur = await s.get(key, READ);
      if (cur && cur.by === me) await s.delete(key);
      break;
    }
    case "setQty": {
      const key = String(b.key || "");
      const q = cleanStr(b.q, 20);
      const all = await loadAll(s);
      for (const id of Object.keys(all.slots)) {
        if (all.slots[id].by !== me) continue;
        await updateOwn(s, "slot:" + id, me, d => {
          d.ing.forEach(r => { if (keyOf(r) === key) r.q = q; });
          return d;
        });
      }
      for (const id of Object.keys(all.extras)) {
        if (all.extras[id].by !== me) continue;
        if (keyOf({ n: all.extras[id].name, u: all.extras[id].u }) !== key) continue;
        await updateOwn(s, "extra:" + id, me, d => { d.q = q; return d; });
      }
      break;
    }
    default:
      return json({ error: "action inconnue" }, 400);
  }

  return json(await loadAll(s));
};
