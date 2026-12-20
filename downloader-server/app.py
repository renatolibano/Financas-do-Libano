"""
Servidor do Baixador (Libano).

Recebe um link de vídeo (YouTube ou qualquer site que o yt-dlp suporte), mostra as opções
disponíveis (MP4 em várias resoluções, MP3 em vários bitrates) e prepara o arquivo para baixar.

Rodar:  uvicorn app:app --host 0.0.0.0 --port 8000
Precisa do ffmpeg instalado (juntar vídeo+áudio e converter para MP3).
Veja o README.md desta pasta.
"""
import hmac
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import uuid
import zipfile
from pathlib import Path
from typing import Optional
from urllib.parse import urlparse

import yt_dlp
from fastapi import FastAPI, Header, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel

API_KEY = os.environ.get("API_KEY", "")                       # chave que o app envia (X-Api-Key). Vazia = sem chave.
ORIGINS = [o.strip() for o in os.environ.get("ALLOWED_ORIGINS", "*").split(",") if o.strip()]
MAX_MINUTES = int(os.environ.get("MAX_DURATION_MIN", "180"))  # limite de duração por vídeo
MAX_PARALLEL = int(os.environ.get("MAX_PARALLEL", "2"))       # downloads ao mesmo tempo
COOKIES_FILE = os.environ.get("COOKIES_FILE", "")             # cookies.txt (opcional, ajuda quando o YouTube pede login)
WORK_DIR = Path(os.environ.get("WORK_DIR", tempfile.gettempdir())) / "libano-baixador"
FRAGMENTS = int(os.environ.get("FRAGMENTS", "4"))                  # fragmentos baixados ao mesmo tempo (use 1 em hospedagem com pouca memória)
JOB_TTL = float(os.environ.get("JOB_TTL_MIN", "120")) * 60       # arquivos prontos ficam disponíveis por este tempo
IG_MAX_ITEMS = int(os.environ.get("INSTAGRAM_MAX_ITEMS", "120"))   # itens listados por vez no Instagram (perfis podem ter milhares)

WORK_DIR.mkdir(parents=True, exist_ok=True)
app = FastAPI(title="Libano Baixador")
app.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_methods=["*"], allow_headers=["*"])
slots = threading.Semaphore(MAX_PARALLEL)


@app.exception_handler(RequestValidationError)
async def validation_error(_: Request, __: RequestValidationError):
    # A tela espera "detail" sempre como texto simples.
    return JSONResponse({"detail": "Pedido inválido: confira o link e as opções escolhidas."}, status_code=422)


def check_key(key: Optional[str]):
    if API_KEY and not hmac.compare_digest(key or "", API_KEY):
        raise HTTPException(401, "Chave do servidor incorreta.")


def check_url(url: str) -> str:
    url = (url or "").strip()
    if not re.match(r"^https?://", url, re.I):
        raise HTTPException(422, "Cole um link que comece com http:// ou https://")
    return url


def base_opts() -> dict:
    o = {"quiet": True, "no_warnings": True, "noplaylist": True, "socket_timeout": 20}
    if COOKIES_FILE and Path(COOKIES_FILE).exists():
        o["cookiefile"] = COOKIES_FILE
    return o


def friendly_error(e: Exception) -> str:
    msg = re.sub(r"\x1b\[[0-9;]*m", "", str(e)).replace("ERROR: ", "").strip()
    low = msg.lower()
    if "sign in" in low or "confirm you" in low or "cookies" in low:
        return "O site pediu login/verificação para liberar esse vídeo. Veja a seção de cookies no README do servidor."
    if "private" in low:
        return "Esse vídeo é privado."
    if "http error 404" in low or "404" in low and "not found" in low:
        return "Não encontrei nada nesse link (erro 404). Confira se o endereço está certo."
    if "http error 403" in low or "http error 401" in low:
        return "O site não deixou acessar esse link (erro 403). Pode ser um vídeo restrito."
    if "unable to download webpage" in low or "urlopen error" in low or "timed out" in low or "name or service" in low:
        return "Não consegui abrir esse link. Confira o endereço e a conexão do servidor."
    if "unsupported url" in low:
        return "Esse link não é de um vídeo que eu consiga baixar."
    if "unavailable" in low or "not available" in low:
        return "Esse vídeo não está disponível."
    return msg[:300] or "Não consegui ler esse link."


# ---------- informações do vídeo ----------
@app.get("/health")
def health():
    try:
        import gallery_dl  # noqa: PLC0415
        gdl = gallery_dl.version.__version__
    except Exception:  # noqa: BLE001
        gdl = None
    return {"ok": True, "yt_dlp": yt_dlp.version.__version__, "gallery_dl": gdl}


@app.get("/api/info")
def info(url: str = Query(...), part: Optional[str] = Query(None), x_api_key: Optional[str] = Header(None)):
    check_key(x_api_key)
    url = check_url(url)
    if is_instagram(url):
        return insta_info(url, part)
    try:
        with yt_dlp.YoutubeDL({**base_opts(), "skip_download": True}) as ydl:
            d = ydl.extract_info(url, download=False)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(422, friendly_error(e))
    if d.get("_type") == "playlist" and d.get("entries"):
        d = next((x for x in d["entries"] if x), d)
    if d.get("is_live"):
        raise HTTPException(422, "Transmissões ao vivo não podem ser baixadas.")

    formats = d.get("formats") or []
    has_video = [f for f in formats if f.get("vcodec") not in (None, "none")]
    audio = [f for f in formats if f.get("acodec") not in (None, "none") and f.get("vcodec") in (None, "none")]
    best_audio_size = max([f.get("filesize") or f.get("filesize_approx") or 0 for f in audio] or [0])

    sizes = {}
    for f in has_video:
        h = f.get("height")
        if not h:
            continue
        size = (f.get("filesize") or f.get("filesize_approx") or 0)
        if f.get("acodec") in (None, "none"):
            size += best_audio_size
        sizes[h] = max(sizes.get(h, 0), size)
    heights = [{"height": h, "size": sizes[h] or None} for h in sorted(sizes, reverse=True)]

    return {
        "title": d.get("title") or "Vídeo",
        "uploader": d.get("uploader") or d.get("channel") or "",
        "duration": d.get("duration"),
        "thumbnail": d.get("thumbnail"),
        "site": d.get("extractor_key") or "",
        "url": d.get("webpage_url") or url,
        "hasVideo": bool(has_video) or bool(d.get("ext") in ("mp4", "webm", "mov", "mkv")),
        "heights": heights,
        "tooLong": bool(d.get("duration") and d["duration"] > MAX_MINUTES * 60),
        "maxMinutes": MAX_MINUTES,
    }


# ---------- Instagram (fotos, carrosséis, reels, stories, destaques, perfis) ----------
# Usa o gallery-dl só para LISTAR os itens (uma consulta ao Instagram); os arquivos são baixados direto do CDN.
# Muitos conteúdos exigem login: use COOKIES_FILE com os cookies do instagram.com (veja o README).
IG_PARTS = {"posts": "{u}/posts/", "reels": "{u}/reels/", "stories": "stories/{u}/", "highlights": "{u}/highlights/",
            "tagged": "{u}/tagged/", "avatar": "{u}/avatar/"}
IG_PART_LABEL = {"posts": "Publicações", "reels": "Reels", "stories": "Stories", "highlights": "Destaques",
                 "tagged": "Marcado", "avatar": "Foto de perfil"}
IG_CDN = (".cdninstagram.com", ".fbcdn.net")
VIDEO_EXT = ("mp4", "webm", "mov", "m4v")
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
LISTINGS: dict = {}


def is_instagram(url: str) -> bool:
    h = (urlparse(url).hostname or "").lower()
    return h == "instagram.com" or h.endswith(".instagram.com")


def insta_classify(url: str):
    segs = [x for x in urlparse(url).path.split("/") if x]
    if not segs:
        return "other", None, None
    a = segs[0]
    if a in ("p", "tv", "reel", "share") or (a == "reels" and len(segs) > 1):
        return "post", None, None
    if len(segs) >= 3 and segs[1] in ("p", "tv", "reel", "reels"):
        return "post", None, None
    if a == "stories":
        if len(segs) > 1 and segs[1] == "highlights":
            return "highlight", None, None
        return ("stories", segs[1], None) if len(segs) > 1 else ("other", None, None)
    if a in ("explore", "accounts", "direct", "reels", "about", "developer", "legal"):
        return "other", None, None
    return "profile", a, (segs[1] if len(segs) > 1 and segs[1] in IG_PARTS else None)


def insta_target(url: str, part: Optional[str]):
    kind, user, url_part = insta_classify(url)
    if kind == "profile":
        part = part if part in IG_PARTS else (url_part or "posts")
        return f"https://www.instagram.com/{IG_PARTS[part].format(u=user)}", kind, user, part
    return url, kind, user, None


def run_gdl(args: list, timeout: int = 150):
    cmd = [sys.executable, "-m", "gallery_dl"]
    if COOKIES_FILE and Path(COOKIES_FILE).exists():
        cmd += ["-C", COOKIES_FILE]
    try:
        return subprocess.run(cmd + args, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout)
    except subprocess.TimeoutExpired:
        raise HTTPException(422, "O Instagram demorou demais para responder. Tente de novo em alguns minutos.")


def insta_error(text: str) -> str:
    low = (text or "").lower()
    if any(k in low for k in ("login", "authrequired", "401", "sessionid", "checkpoint")):
        return "O Instagram pediu login para liberar esse conteúdo. Coloque os cookies da sua conta no servidor (veja a seção Instagram do README)."
    if "429" in low or "too many" in low or "rate limit" in low:
        return "O Instagram limitou os pedidos. Espere alguns minutos e tente de novo."
    if "404" in low or "not found" in low or "could not be found" in low:
        return "Não encontrei esse conteúdo (foi apagado, o link está errado ou a conta é privada)."
    if "private" in low:
        return "Esse perfil é privado. Só dá para baixar se a conta dos cookies seguir o perfil."
    lines = [x.strip() for x in (text or "").splitlines() if x.strip()]
    return (lines[-1][:300] if lines else "Não consegui ler esse link do Instagram.")


def parse_gdl(out: str):
    """Lê a saída `gallery-dl -j` e devolve (itens, legenda, dono). Mensagem tipo 3 = arquivo."""
    try:
        data = json.loads(out or "[]")
    except ValueError:
        return [], "", ""
    items, caption, owner = [], "", ""
    for ent in data if isinstance(data, list) else []:
        if not isinstance(ent, list) or len(ent) < 3 or ent[0] != 3 or not isinstance(ent[1], str) or not ent[1].startswith("http"):
            continue
        url, m = ent[1], (ent[2] if isinstance(ent[2], dict) else {})
        ext = str(m.get("extension") or "").lower() or Path(urlparse(url).path).suffix.lstrip(".").lower()
        video = bool(m.get("video_url")) or ext in VIDEO_EXT
        items.append({"n": len(items) + 1, "url": url, "ext": ext or ("mp4" if video else "jpg"), "video": video,
                      "thumb": m.get("display_url") or (None if video else url), "w": m.get("width"), "h": m.get("height"),
                      "user": str(m.get("username") or ""), "code": str(m.get("post_shortcode") or ""), "date": str(m.get("date") or "")[:10]})
        caption = caption or str(m.get("description") or "")
        owner = owner or str(m.get("username") or "")
    return items, caption, owner


def insta_info(url: str, part: Optional[str]):
    target, kind, user, part = insta_target(url, part)
    if kind == "other":
        raise HTTPException(422, "Cole o link de uma publicação, reel, story, destaque ou perfil do Instagram.")
    p = run_gdl(["-j", "--range", f"1-{IG_MAX_ITEMS + 1}", target])
    items, caption, owner = parse_gdl(p.stdout)
    if not items:
        raise HTTPException(422, insta_error(p.stderr) if (p.stderr or "").strip() else "Não achei nada para baixar nesse link.")
    truncated = len(items) > IG_MAX_ITEMS
    items = items[:IG_MAX_ITEMS]
    token = uuid.uuid4().hex
    LISTINGS[token] = {"items": items, "caption": caption if kind == "post" else "", "user": owner or user or "", "created": time.time()}
    who = f"@{owner or user}" if (owner or user) else "Instagram"
    title = (caption.strip().splitlines()[0][:80] if (kind == "post" and caption.strip()) else
             f"{who} · {IG_PART_LABEL[part]}" if part else f"Conteúdo de {who}")
    first = next((i for i in items if i["thumb"]), None)
    return {
        "instagram": True, "kind": kind, "part": part, "user": owner or user or "",
        "parts": [{"key": k, "label": v} for k, v in IG_PART_LABEL.items()] if kind == "profile" else [],
        "title": title, "uploader": who, "duration": None, "thumbnail": first["thumb"] if first else None, "site": "Instagram",
        "url": url, "hasVideo": any(i["video"] for i in items), "heights": [], "tooLong": False, "maxMinutes": MAX_MINUTES,
        "listing": token, "caption": LISTINGS[token]["caption"], "truncated": truncated, "maxItems": IG_MAX_ITEMS,
        "items": [{"n": i["n"], "video": i["video"], "thumb": i["thumb"], "w": i["w"], "h": i["h"], "date": i["date"]} for i in items],
    }


def cdn_ok(u: str) -> bool:
    p = urlparse(u)
    return p.scheme == "https" and any((p.hostname or "").lower().endswith(x) for x in IG_CDN)


def fetch_cdn(url: str, dest: Path, cb):
    if not cdn_ok(url):
        raise RuntimeError("Endereço de arquivo não permitido.")
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Referer": "https://www.instagram.com/"})
    with urllib.request.urlopen(req, timeout=30) as r, open(dest, "wb") as f:
        total, done = int(r.headers.get("Content-Length") or 0), 0
        while True:
            chunk = r.read(262144)
            if not chunk:
                break
            f.write(chunk)
            done += len(chunk)
            cb(done / total if total else 0)
    cb(1)


def safe_name(n: str) -> str:
    return re.sub(r'[\\/:*?"<>|\x00-\x1f]+', "_", n).strip(" .")[:150] or "arquivo"


def run_insta_job(job: dict, body: "JobIn"):
    with slots:
        job["status"] = "downloading"
        out_dir = WORK_DIR / job["id"]
        out_dir.mkdir(parents=True, exist_ok=True)
        try:
            L = LISTINGS.get(body.listing or "")
            if not L:
                raise RuntimeError("A lista desse link expirou. Busque o link de novo.")
            want = set(body.items or [])
            sel = [i for i in L["items"] if i["n"] in want]
            if body.audio:
                sel = [i for i in sel if i["video"]]
                if not sel:
                    raise RuntimeError("Nenhum item escolhido é vídeo, então não há áudio para extrair.")
            if not sel:
                raise RuntimeError("Escolha pelo menos um item.")
            files = []
            for k, it in enumerate(sel):
                dest = out_dir / safe_name(f"{it['user'] or 'instagram'}_{it['code'] or it['date'] or 'item'}_{it['n']:02d}.{it['ext']}")
                fetch_cdn(it["url"], dest, lambda fr, k=k: job.update(progress=round(((k + fr) / len(sel)) * 92, 1)))
                if body.audio:
                    job["status"] = "processing"
                    mp3 = dest.with_suffix(".mp3")
                    r = subprocess.run(["ffmpeg", "-y", "-i", str(dest), "-vn", "-b:a", f"{body.bitrate}k", str(mp3)], capture_output=True, timeout=300)
                    dest.unlink(missing_ok=True)
                    if r.returncode != 0 or not mp3.exists():
                        raise RuntimeError("Não consegui extrair o áudio (o ffmpeg precisa estar instalado).")
                    dest = mp3
                files.append(dest)
            cap = L["caption"] if body.caption else ""
            if len(files) == 1 and not cap:
                final = files[0]
            else:
                job["status"] = "processing"
                final = out_dir / safe_name(f"instagram_{L['user'] or 'itens'}_{len(files)}-itens.zip")
                with zipfile.ZipFile(final, "w", zipfile.ZIP_STORED) as z:
                    for f in files:
                        z.write(f, f.name)
                    if cap:
                        z.writestr("legenda.txt", cap)
            job.update(status="done", progress=100, path=str(final), filename=final.name, size=final.stat().st_size, touched=time.time())
        except Exception as e:  # noqa: BLE001
            job.update(status="error", error=str(e)[:300] or "Falha ao baixar do Instagram.")
            shutil.rmtree(out_dir, ignore_errors=True)


# ---------- downloads ----------
class JobIn(BaseModel):
    url: str
    kind: str = "mp4"                 # "mp4" ou "mp3"
    height: Optional[int] = None      # só para mp4; None = melhor qualidade
    bitrate: int = 192                # só para mp3 (kbps)
    listing: Optional[str] = None     # Instagram: id da lista devolvida por /api/info
    items: Optional[list[int]] = None # Instagram: números dos itens escolhidos
    audio: bool = False               # Instagram: extrair só o áudio (MP3) dos vídeos escolhidos
    caption: bool = False             # Instagram: incluir a legenda (legenda.txt) no .zip


JOBS: dict = {}
LOCK = threading.Lock()


def run_job(job: dict, body: JobIn):
    with slots:
        job["status"] = "downloading"
        out_dir = WORK_DIR / job["id"]
        out_dir.mkdir(parents=True, exist_ok=True)

        def hook(d):
            if d.get("status") == "downloading":
                total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
                done = d.get("downloaded_bytes") or 0
                pct = (done / total) if total else 0
                streams = len((d.get("info_dict") or {}).get("requested_formats") or []) or 1
                fname = d.get("filename")
                if fname != job.get("_last_file"):
                    if job.get("_last_file"):
                        job["_stage"] += 1
                    job["_last_file"] = fname
                stage = min(job["_stage"], streams - 1)
                job["progress"] = max(job["progress"], round(((stage + pct) / streams) * 92, 1))
                job["speed"] = d.get("speed")
                job["eta"] = d.get("eta")
            elif d.get("status") == "finished":
                job["speed"] = None

        def pp_hook(d):
            if d.get("status") == "started":
                job["status"] = "processing"
                job["progress"] = max(job["progress"], 95)

        opts = {
            **base_opts(),
            "outtmpl": str(out_dir / "%(title).150B.%(ext)s"),
            "windowsfilenames": True,
            "progress_hooks": [hook],
            "postprocessor_hooks": [pp_hook],
            "concurrent_fragment_downloads": FRAGMENTS,
            "match_filter": yt_dlp.utils.match_filter_func(f"duration <=? {MAX_MINUTES * 60}"),
        }
        if body.kind == "mp3":
            opts["format"] = "bestaudio/best"
            opts["postprocessors"] = [
                {"key": "FFmpegExtractAudio", "preferredcodec": "mp3", "preferredquality": str(body.bitrate)},
                {"key": "FFmpegMetadata"},
            ]
        else:
            h = body.height
            if h:
                opts["format"] = f"bv*[height<={h}][ext=mp4]+ba[ext=m4a]/bv*[height<={h}]+ba/b[height<={h}]/b"
            else:
                opts["format"] = "bv*[ext=mp4]+ba[ext=m4a]/bv*+ba/b"
            opts["merge_output_format"] = "mp4"

        try:
            with yt_dlp.YoutubeDL(opts) as ydl:
                ydl.download([body.url])
            files = [p for p in out_dir.iterdir() if p.is_file() and p.suffix not in (".part", ".ytdl", ".temp")]
            if not files:
                raise RuntimeError(f"Vídeo maior que o limite de {MAX_MINUTES} minutos ou indisponível.")
            f = max(files, key=lambda p: p.stat().st_size)
            job.update(status="done", progress=100, path=str(f), filename=f.name, size=f.stat().st_size, touched=time.time())
        except Exception as e:  # noqa: BLE001
            job.update(status="error", error=friendly_error(e))
            shutil.rmtree(out_dir, ignore_errors=True)


@app.post("/api/jobs")
def create_job(body: JobIn, x_api_key: Optional[str] = Header(None)):
    check_key(x_api_key)
    body.url = check_url(body.url)
    if body.kind not in ("mp4", "mp3", "insta"):
        raise HTTPException(422, "Formato inválido.")
    job = {"id": uuid.uuid4().hex, "status": "queued", "progress": 0, "speed": None, "eta": None,
           "created": time.time(), "_stage": 0, "_last_file": None}
    with LOCK:
        JOBS[job["id"]] = job
    threading.Thread(target=run_insta_job if body.kind == "insta" else run_job, args=(job, body), daemon=True).start()
    return {"id": job["id"]}


def public(job: dict) -> dict:
    return {k: job.get(k) for k in ("id", "status", "progress", "speed", "eta", "filename", "size", "error")}


@app.get("/api/jobs/{job_id}")
def job_status(job_id: str, x_api_key: Optional[str] = Header(None)):
    check_key(x_api_key)
    job = JOBS.get(job_id)
    if not job:
        raise HTTPException(404, "Download não encontrado (pode ter expirado).")
    return public(job)


@app.get("/api/file/{job_id}")
def get_file(job_id: str):
    # O id do download é aleatório (128 bits) e só quem pediu o download o conhece.
    job = JOBS.get(job_id)
    if not job or job.get("status") != "done" or not job.get("path") or not Path(job["path"]).exists():
        raise HTTPException(404, "Arquivo não encontrado (pode ter expirado). Peça o download de novo.")
    job["touched"] = time.time()  # o prazo de expiração conta a partir do último acesso, não do início do job
    return FileResponse(job["path"], filename=job["filename"], media_type="application/octet-stream")


def cleaner():
    while True:
        time.sleep(60)
        now = time.time()
        with LOCK:
            old = [j for j in JOBS.values() if now - j.get("touched", j["created"]) > JOB_TTL and j["status"] in ("done", "error")]
            for j in old:
                shutil.rmtree(WORK_DIR / j["id"], ignore_errors=True)
                JOBS.pop(j["id"], None)
            for k in [k for k, v in LISTINGS.items() if now - v["created"] > JOB_TTL]:
                LISTINGS.pop(k, None)


threading.Thread(target=cleaner, daemon=True).start()
