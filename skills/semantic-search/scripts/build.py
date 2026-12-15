from openai import OpenAI
import mysql.connector
import hashlib, json

from pathlib import Path
from dotenv import load_dotenv
from datetime import datetime, timezone

import sys, os

import numpy as np

SKILL_DIR = Path(__file__).resolve().parent.parent
# The index is two files: the vectors as a float32 NumPy matrix (row n = listing n),
# and a small JSON file with the ids, hashes, model, and build date.
OUT = SKILL_DIR / "embeddings" / "listings.npy"
# The old format (one big JSON file). Only read once, to convert it without re-embedding.
LEGACY_JSON = SKILL_DIR / "embeddings" / "listings.json"
MODEL = "text-embedding-3-small"

TYPE_LABELS = {
    "SingleFamilyResidence": "Single family home", 
    "Condominium" : "Condo",
    "Townhouse" : "Townhome",
    "UnimprovedLand" : "Land"
}

def load_settings():
    load_dotenv(SKILL_DIR.parent / "mls-integration" / ".env")
    load_dotenv(SKILL_DIR / ".env")
    load_dotenv(SKILL_DIR.parent / ".env")   # skills/.env, the shared settings file

def fetch_active_listings():
    conn = mysql.connector.connect(
        host = os.environ["MYSQL_HOST"], 
        user = os.environ["MYSQL_USER"],
        password = os.environ["MYSQL_PASSWORD"],
        database = os.environ["MYSQL_DATABASE"]
    )
    try:
        cur = conn.cursor(dictionary = True)

        cur.execute("""
        SELECT L_ListingID, L_Type_, L_City, L_Keyword2, LM_Dec_3, LM_Int2_3,
            YearBuilt, L_SystemPrice, L_Remarks
        FROM rets_property
        WHERE L_Status = %s
        """, ("Active",))
        return cur.fetchall()
    finally:
        conn.close()


def listing_text(row: dict) -> str:
    parts = []
    kind = TYPE_LABELS.get(row["L_Type_"], row["L_Type_"] or "Home")
    parts.append(f"{kind} in {row['L_City']}, CA." if row["L_City"] else f"{kind}.")
    if row["L_Keyword2"]: parts.append(f"{row['L_Keyword2']} beds.")
    if row["LM_Dec_3"]:   parts.append(f"{float(row['LM_Dec_3']):g} baths.")
    if row["LM_Int2_3"]:  parts.append(f"{int(row['LM_Int2_3']):,} sq ft.")
    if row["YearBuilt"]:  parts.append(f"Built {row['YearBuilt']}.")
    if row["L_SystemPrice"]: parts.append(f"Price: ${int(row['L_SystemPrice']):,}.")
    if row["L_Remarks"]:  parts.append(row["L_Remarks"])
    return " ".join(" ".join(parts).split())[:8000]


def meta_path(path: Path) -> Path:
    return path.with_suffix(".meta.json")     # listings.npy -> listings.meta.json


def load_index(path: Path = OUT, mmap: bool = False):
    """(meta, matrix), or None if there's no complete index at path.
    mmap=True reads rows from disk only when they're used, so loading is instant."""
    if not path.exists() or not meta_path(path).exists():
        return None
    meta = json.loads(meta_path(path).read_text())
    matrix = np.load(path, mmap_mode="r" if mmap else None)
    if len(matrix) != len(meta["ids"]):
        return None     # the two files don't belong together: treat as no index
    return meta, matrix


def load_previous(path: Path = OUT, legacy: Path | None = LEGACY_JSON) -> dict:
    index = load_index(path, mmap=True)
    if index:
        meta, matrix = index
        if meta["model"] != MODEL:
            return {}
        return {i: {"id": i, "hash": h, "embedding": matrix[n]}
                for n, (i, h) in enumerate(zip(meta["ids"], meta["hashes"]))}
    if legacy and legacy.exists():
        print(f"Converting {legacy.name} to the faster format (no re-embedding needed)...", file=sys.stderr)
        saved = json.loads(legacy.read_text())
        if saved["model"] != MODEL:
            return {}
        return {l["id"]: l for l in saved["listings"]}
    return {}


def split_changed(rows, old_em):
    todo, keep = [], []
    for row in rows:
        text = listing_text(row)
        h = hashlib.sha256(text.encode()).hexdigest()
        prev = old_em.get(str(row["L_ListingID"]))
        if prev and prev["hash"] == h:
            keep.append(prev)
        else:
            todo.append({"id": str(row["L_ListingID"]), "hash" : h, "text" : text})
    return keep, todo

def embed_texts(client, texts: list[str], model: str = MODEL, batch_size: int = 100) -> tuple[list[list[float]], int]:
    tokens = 0
    embeddings: list[list[float]] = []
    for i in range(0, len(texts), batch_size):
        batch = texts[i:i + batch_size]
        embed = client.embeddings.create(model=model, input = batch)
        embeddings.extend(item.embedding for item in sorted(embed.data, key = lambda d: d.index))
        tokens += embed.usage.total_tokens
        print(f"Embedded {min(i + batch_size, len(texts))} / {len(texts)}", file=sys.stderr)
    return embeddings, tokens

def save(listings: list[dict], path: Path = OUT):
    path.parent.mkdir(parents = True, exist_ok = True)
    if listings:
        matrix = np.array([t["embedding"] for t in listings], dtype = np.float32)
    else:
        matrix = np.zeros((0, 0), dtype = np.float32)
    meta = {
        "model": MODEL,
        "built_at": datetime.now(timezone.utc).isoformat(),
        "ids": [t["id"] for t in listings],
        "hashes": [t["hash"] for t in listings],
    }
    # Write both to temp files first, then swap them in, so a crash never leaves a half-written index.
    tmp = path.with_name(path.name + ".tmp")
    meta_tmp = meta_path(path).with_name(meta_path(path).name + ".tmp")
    with open(tmp, "wb") as f:
        np.save(f, matrix)
    meta_tmp.write_text(json.dumps(meta))
    tmp.replace(path)
    meta_tmp.replace(meta_path(path))

def main():
    load_settings()
    rows = fetch_active_listings()
    old_emb = load_previous()
    keep, todo = split_changed(rows, old_emb)

    client = OpenAI(max_retries=8)
    tokens = 0
    done = []
    CHUNK = 1000
    for i in range(0, len(todo), CHUNK):
        part = todo[i:i + CHUNK]
        vectors, used = embed_texts(client, [t['text'] for t in part])
        for t, vec in zip(part, vectors):
            t['embedding'] = vec
        done.extend(part)
        tokens += used
        save(keep + done, OUT)
        print(f"Saved progress: {len(done)} / {len(todo)}", file=sys.stderr)
    if not todo:
        save(keep, OUT)    # nothing new, but sold listings still drop out (and an old JSON index gets converted)

    print(f"Done: {len(todo)} embedded, {len(keep)} reused, "
      f"{len(old_emb) - len(keep)} removed, {tokens:,} tokens used")
    if LEGACY_JSON.exists():
        print(f"The old {LEGACY_JSON.name} isn't used anymore. You can move it to the Trash.")

if __name__ == "__main__":
    main()