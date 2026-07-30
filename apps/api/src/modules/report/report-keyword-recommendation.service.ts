import { BadGatewayException, BadRequestException, Injectable } from "@nestjs/common";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { ReportAiService } from "./report-ai.service";

const MAX_RESPONSE_BYTES = 1_000_000;
const MAX_REDIRECTS = 5;

@Injectable()
export class ReportKeywordRecommendationService {
  constructor(private readonly ai: ReportAiService) {}

  async recommend(rawUrl: string) {
    const source = await this.readSource(rawUrl);
    const recommendation = await this.ai.recommendSearchTerms(source);
    return {
      sourceUrl: source.url,
      sourceTitle: source.title,
      sourceDescription: source.description,
      ...recommendation,
    };
  }

  private async readSource(rawUrl: string): Promise<{
    url: string;
    title: string;
    description: string;
    content: string;
  }> {
    let current = this.parsePublicUrl(rawUrl);
    for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
      await this.assertPublicHost(current);
      let response: Response;
      try {
        response = await fetch(current, {
          method: "GET",
          redirect: "manual",
          headers: {
            Accept: "text/html,application/xhtml+xml,text/plain;q=0.8",
            "User-Agent": "SIOS-Keyword-Recommender/1.0",
          },
          signal: AbortSignal.timeout(20_000),
        });
      } catch (error) {
        throw new BadGatewayException(
          `URL sumber tidak dapat dibaca: ${
            error instanceof Error ? error.message : "network error"
          }`,
        );
      }

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) throw new BadGatewayException("Redirect URL sumber tidak valid");
        current = this.parsePublicUrl(new URL(location, current).toString());
        continue;
      }
      if (!response.ok) {
        throw new BadGatewayException(`URL sumber gagal dibaca (${response.status})`);
      }
      const contentType = response.headers.get("content-type")?.toLocaleLowerCase() ?? "";
      if (
        !contentType.includes("text/html") &&
        !contentType.includes("application/xhtml+xml") &&
        !contentType.includes("text/plain")
      ) {
        throw new BadRequestException(
          "URL harus mengarah ke halaman berita atau posting berbasis teks",
        );
      }
      const declaredLength = Number(response.headers.get("content-length") ?? 0);
      if (declaredLength > MAX_RESPONSE_BYTES) {
        throw new BadRequestException("Halaman sumber terlalu besar untuk dianalisis");
      }
      const bytes = await this.readLimitedBody(response);
      const html = new TextDecoder("utf-8").decode(bytes);
      const extracted = this.extractContent(html, contentType);
      if (extracted.content.length < 80) {
        throw new BadRequestException("Isi berita atau posting tidak cukup untuk dianalisis");
      }
      return { url: current.toString(), ...extracted };
    }
    throw new BadRequestException(`URL melakukan redirect lebih dari ${MAX_REDIRECTS} kali`);
  }

  private async readLimitedBody(response: Response): Promise<Uint8Array> {
    if (!response.body) return new Uint8Array();
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_RESPONSE_BYTES) {
          await reader.cancel();
          throw new BadRequestException("Halaman sumber terlalu besar untuk dianalisis");
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return bytes;
  }

  private parsePublicUrl(rawUrl: string): URL {
    let url: URL;
    try {
      url = new URL(rawUrl.trim());
    } catch {
      throw new BadRequestException("URL sumber tidak valid");
    }
    if (!["http:", "https:"].includes(url.protocol)) {
      throw new BadRequestException("URL sumber hanya mendukung HTTP atau HTTPS");
    }
    if (url.username || url.password) {
      throw new BadRequestException("URL sumber tidak boleh memuat kredensial");
    }
    if (!url.hostname || (url.port && !["80", "443"].includes(url.port))) {
      throw new BadRequestException("Host atau port URL sumber tidak diizinkan");
    }
    return url;
  }

  private async assertPublicHost(url: URL): Promise<void> {
    const hostname = url.hostname.toLocaleLowerCase().replace(/\.$/, "");
    if (
      hostname === "localhost" ||
      hostname.endsWith(".localhost") ||
      hostname.endsWith(".local") ||
      hostname.endsWith(".internal")
    ) {
      throw new BadRequestException("URL jaringan lokal tidak diizinkan");
    }
    let addresses: Array<{ address: string }>;
    try {
      addresses = isIP(hostname)
        ? [{ address: hostname }]
        : await lookup(hostname, { all: true, verbatim: true });
    } catch {
      throw new BadRequestException("Host URL sumber tidak dapat ditemukan");
    }
    if (addresses.length === 0 || addresses.some(({ address }) => this.isPrivateAddress(address))) {
      throw new BadRequestException("URL jaringan privat atau khusus tidak diizinkan");
    }
  }

  private isPrivateAddress(rawAddress: string): boolean {
    const address = rawAddress.toLocaleLowerCase();
    const mapped = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)?.[1];
    if (mapped) return this.isPrivateAddress(mapped);
    if (address.includes(":")) {
      return (
        address === "::" ||
        address === "::1" ||
        address.startsWith("fc") ||
        address.startsWith("fd") ||
        /^fe[89ab]/.test(address) ||
        address.startsWith("ff")
      );
    }
    const octets = address.split(".").map(Number);
    if (octets.length !== 4 || octets.some((value) => !Number.isInteger(value))) return true;
    const a = octets[0]!;
    const b = octets[1]!;
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }

  private extractContent(
    raw: string,
    contentType: string,
  ): { title: string; description: string; content: string } {
    if (contentType.includes("text/plain")) {
      const content = this.cleanText(raw).slice(0, 16_000);
      return { title: "", description: content.slice(0, 300), content };
    }
    const structured = this.articleJsonLd(raw);
    const title =
      structured.title ||
      this.metaContent(raw, "property", "og:title") ||
      this.metaContent(raw, "name", "twitter:title") ||
      this.tagContent(raw, "title");
    const description =
      structured.description ||
      this.metaContent(raw, "property", "og:description") ||
      this.metaContent(raw, "name", "description") ||
      this.metaContent(raw, "name", "twitter:description");
    const article = raw.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1] ?? "";
    const content = this.cleanText(structured.body || article || raw).slice(0, 16_000);
    return {
      title: this.cleanText(title).slice(0, 300),
      description: this.cleanText(description).slice(0, 1_000),
      content,
    };
  }

  private articleJsonLd(html: string): { title: string; description: string; body: string } {
    const candidates: unknown[] = [];
    for (const match of html.matchAll(
      /<script\b[^>]*type=["']application\/ld\+json[^"']*["'][^>]*>([\s\S]*?)<\/script>/gi,
    )) {
      try {
        candidates.push(JSON.parse(this.decodeEntities(match[1] ?? "")));
      } catch {
        // Invalid publisher JSON-LD is ignored; regular HTML extraction remains available.
      }
    }
    const records: Record<string, unknown>[] = [];
    const visit = (value: unknown) => {
      if (Array.isArray(value)) return value.forEach(visit);
      if (!value || typeof value !== "object") return;
      const record = value as Record<string, unknown>;
      records.push(record);
      if (Array.isArray(record["@graph"])) record["@graph"].forEach(visit);
    };
    candidates.forEach(visit);
    const article =
      records.find((record) => {
        const type = record["@type"];
        const types = Array.isArray(type) ? type : [type];
        return types.some((item) => /Article|NewsArticle|SocialMediaPosting/i.test(String(item)));
      }) ?? records.find((record) => typeof record.articleBody === "string");
    return {
      title: typeof article?.headline === "string" ? article.headline : "",
      description: typeof article?.description === "string" ? article.description : "",
      body: typeof article?.articleBody === "string" ? article.articleBody : "",
    };
  }

  private metaContent(html: string, attribute: "name" | "property", value: string): string {
    const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const first = html.match(
      new RegExp(
        `<meta\\b[^>]*${attribute}=["']${escaped}["'][^>]*content=["']([^"']*)["'][^>]*>`,
        "i",
      ),
    )?.[1];
    if (first) return this.decodeEntities(first);
    return this.decodeEntities(
      html.match(
        new RegExp(
          `<meta\\b[^>]*content=["']([^"']*)["'][^>]*${attribute}=["']${escaped}["'][^>]*>`,
          "i",
        ),
      )?.[1] ?? "",
    );
  }

  private tagContent(html: string, tag: string): string {
    return this.decodeEntities(
      html.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"))?.[1] ?? "",
    );
  }

  private cleanText(value: string): string {
    return this.decodeEntities(
      value
        .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
        .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
        .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, " ")
        .replace(/<[^>]+>/g, " "),
    )
      .replace(/\s+/g, " ")
      .trim();
  }

  private decodeEntities(value: string): string {
    const named: Record<string, string> = {
      amp: "&",
      apos: "'",
      gt: ">",
      lt: "<",
      nbsp: " ",
      quot: '"',
    };
    return value
      .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
      .replace(/&#x([0-9a-f]+);/gi, (_, code: string) =>
        String.fromCodePoint(Number.parseInt(code, 16)),
      )
      .replace(/&([a-z]+);/gi, (entity, name: string) => named[name.toLocaleLowerCase()] ?? entity);
  }
}
