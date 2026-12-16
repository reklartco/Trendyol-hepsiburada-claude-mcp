export type Query = Record<string, string | number | boolean | undefined | null | Array<string | number>>;

export class ApiError extends Error {
  constructor(public status: number, message: string, public body?: unknown) {
    super(message);
  }
}

export function buildUrl(base: string, path: string, query?: Query): string {
  const url = new URL(base.replace(/\/$/, "") + (path.startsWith("/") ? path : "/" + path));
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null || v === "") continue;
      url.searchParams.set(k, Array.isArray(v) ? v.join(",") : String(v));
    }
  }
  return url.toString();
}

function redact(text: string, secrets: string[]): string {
  let t = text;
  for (const s of secrets) if (s && s.length > 3) t = t.split(s).join("***");
  return t;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function request(opts: {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: unknown;
  /** JSON yerine olduğu gibi gönderilecek gövde (ör. FormData) */
  rawBody?: FormData;
  secrets: string[];
  retries?: number;
}): Promise<unknown> {
  const { method, url, headers, body, rawBody, secrets } = opts;
  const retries = opts.retries ?? 2;
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers: { Accept: "application/json", ...(body !== undefined && !rawBody ? { "Content-Type": "application/json" } : {}), ...headers },
        body: rawBody ?? (body !== undefined ? JSON.stringify(body) : undefined),
        signal: AbortSignal.timeout(60_000),
      });
    } catch (e: any) {
      if (attempt < retries) {
        await sleep(1000 * (attempt + 1));
        continue;
      }
      throw new ApiError(0, `Bağlantı hatası: ${redact(String(e?.message ?? e), secrets)}`);
    }

    if ((res.status === 429 || res.status >= 500) && attempt < retries) {
      const ra = Number(res.headers.get("retry-after"));
      await sleep(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 1500 * (attempt + 1));
      continue;
    }

    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      /* düz metin */
    }
    if (!res.ok) {
      const hint =
        res.status === 401
          ? " (kimlik bilgisi hatalı olabilir)"
          : res.status === 403
            ? " (User-Agent eksik/yanlış ya da entegratör yetkisi yok olabilir)"
            : res.status === 429
              ? " (istek limiti aşıldı, biraz sonra tekrar deneyin)"
              : "";
      const snippet = redact(typeof parsed === "string" ? parsed : JSON.stringify(parsed), secrets).slice(0, 2000);
      throw new ApiError(res.status, `HTTP ${res.status}${hint}: ${snippet}`, parsed);
    }
    return parsed;
  }
}

export function basicAuth(user: string, pass: string): string {
  return "Basic " + Buffer.from(`${user}:${pass}`).toString("base64");
}
