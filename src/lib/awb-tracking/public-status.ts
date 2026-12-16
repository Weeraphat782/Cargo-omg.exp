/** Public AWB status shape for the marketing site. No Supabase, no emails. */

export const PUBLIC_AWB_STATUSES = ['booked', 'received', 'departed', 'arrived', 'delivered'] as const;
export type PublicAwbStatus = (typeof PUBLIC_AWB_STATUSES)[number];

export const PUBLIC_HISTORY_LIMIT = 40;

const MILESTONE_LABEL: Record<PublicAwbStatus, string> = {
  booked: 'Booked',
  received: 'Received',
  departed: 'Departed',
  arrived: 'Arrived',
  delivered: 'Delivered',
};

/** Rank of the furthest public milestone. `received` is never stored. */
const RANK: Record<PublicAwbStatus, number> = {
  booked: 0,
  received: 1,
  departed: 2,
  arrived: 3,
  delivered: 4,
};

export const AWB_NOT_FOUND_MESSAGE =
  'No shipment found for this AWB yet. New bookings can take up to 24 hours to appear after the next status sync.';

export type PublicPlace = { code: string | null; name: string | null };

export type PublicMilestone = {
  key: PublicAwbStatus;
  label: string;
  done: boolean;
  time: string | null;
  location_code: string | null;
  location_name: string | null;
};

export type PublicHistoryEvent = {
  time: string;
  event_label: string;
  location_code: string | null;
  location_name: string | null;
  flight: string | null;
};

export type PublicAwbFound = {
  found: true;
  awb: string;
  status: PublicAwbStatus;
  status_label: string;
  origin: PublicPlace;
  destination: PublicPlace;
  final_destination: PublicPlace | null;
  flight: string | null;
  pieces: number | null;
  pieces_text: string | null;
  weight_kg: number | null;
  shipper_name: string | null;
  consignee_name: string | null;
  omg_ref: string | null;
  milestones: PublicMilestone[];
  history: PublicHistoryEvent[];
  last_synced_at: string | null;
};

export type PublicAwbHistoryRow = {
  status: string | null;
  checked_at: string | null;
  created_at: string | null;
};

export type PublicAwbInput = {
  awb_display: string;
  tracking_status: string | null;
  tracking_checked_at: string | null;
  delivered_at: string | null;
  awb_origin: string | null;
  awb_destination: string | null;
  destination: string | null;
  requested_destination: string | null;
  pallets: unknown;
  total_actual_weight: number | null;
  flight_no: string | null;
  booking_origin: string | null;
  booking_destination: string | null;
  booking_routing: string | null;
  booking_pieces_text: string | null;
  booking_packaging: string | null;
  booking_net_weight: number | null;
  booking_shipper: string | null;
  booking_consignee: string | null;
  customer_name: string | null;
  company_name: string | null;
  consignee_name: string | null;
  quotation_no: string | null;
  history: PublicAwbHistoryRow[];
};

const DEFAULT_ORIGINS = [
  'https://omgexp.com',
  'https://www.omgexp.com',
  'https://web.omgexp.com',
  'https://omgcargo.tech',
  'https://www.omgcargo.tech',
];

const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const SAFE_PIECES =
  /^\d+\s+(cartons?|pallets?|boxes|pieces)(\s*\/\s*\d+\s+(cartons?|pallets?|boxes|pieces))*$/i;

export function parsePublicAwb(
  input: string
): { ok: true; digits: string; display: string } | { ok: false; error: 'invalid_awb'; message: string } {
  const raw = input.trim();
  if (!raw) {
    return { ok: false, error: 'invalid_awb', message: 'Enter an AWB number.' };
  }
  if (!/^[\d\s-]+$/.test(raw)) {
    return {
      ok: false,
      error: 'invalid_awb',
      message: 'AWB must be a 3-digit airline prefix and 8 digits. Dashes and spaces are optional.',
    };
  }
  const digits = raw.replace(/\D/g, '');
  if (digits.length !== 11) {
    return {
      ok: false,
      error: 'invalid_awb',
      message: 'AWB must be 11 digits: a 3-digit airline prefix plus an 8-digit serial.',
    };
  }
  const serial = Number(digits.slice(3, 10));
  const check = Number(digits[10]);
  if (serial % 7 !== check) {
    return {
      ok: false,
      error: 'invalid_awb',
      message: 'AWB check digit is invalid. The last digit must equal the first 7 serial digits modulo 7.',
    };
  }
  return { ok: true, digits, display: `${digits.slice(0, 3)}-${digits.slice(3)}` };
}

function splitCsv(value: string | undefined): string[] {
  if (!value) return [];
  return value.split(',').map((s) => s.trim()).filter(Boolean);
}

export function isPublicAwbOriginAllowed(
  origin: string | null,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  if (!origin) return false;
  const allowed = new Set([
    ...DEFAULT_ORIGINS,
    ...splitCsv(env.PUBLIC_AWB_ALLOWED_ORIGINS),
    ...splitCsv(env.MARKETING_SITE_ORIGIN),
  ]);
  if (allowed.has(origin)) return true;
  if (LOCAL_ORIGIN.test(origin)) return true;
  const project = env.PUBLIC_AWB_VERCEL_PROJECT?.trim().toLowerCase() ?? '';
  if (project && /^[a-z0-9-]+$/.test(project)) {
    const host = origin.toLowerCase();
    if (host === `https://${project}.vercel.app`) return true;
    if (host.startsWith(`https://${project}-`) && host.endsWith('.vercel.app')) return true;
  }
  return false;
}

export function publicAwbCorsHeaders(
  origin: string | null,
  env?: NodeJS.ProcessEnv
): Record<string, string> {
  const headers: Record<string, string> = { Vary: 'Origin' };
  if (!origin || !isPublicAwbOriginAllowed(origin, env)) return headers;
  headers['Access-Control-Allow-Origin'] = origin;
  headers['Access-Control-Allow-Methods'] = 'GET, OPTIONS';
  headers['Access-Control-Allow-Headers'] = 'Content-Type';
  headers['Access-Control-Max-Age'] = '86400';
  return headers;
}

export function publicAwbRateLimitPerMin(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.PUBLIC_AWB_RATE_LIMIT_PER_MIN);
  if (!Number.isFinite(n) || n < 1) return 30;
  return Math.min(300, Math.floor(n));
}

/** Sliding window. Returns the timestamps to keep (including this hit when allowed). */
export function consumeRateLimit(
  timestamps: number[],
  now: number,
  limit: number,
  windowMs = 60_000
): { timestamps: number[]; allowed: boolean; retryAfterSec: number } {
  const fresh = timestamps.filter((t) => now - t < windowMs).sort((a, b) => a - b);
  if (fresh.length >= limit) {
    const oldest = fresh[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    return { timestamps: fresh, allowed: false, retryAfterSec };
  }
  fresh.push(now);
  return { timestamps: fresh, allowed: true, retryAfterSec: 0 };
}

function asIata(value: string | null | undefined): string | null {
  const t = value?.trim().toUpperCase() ?? '';
  return /^[A-Z]{3}$/.test(t) ? t : null;
}

function placeName(value: string | null | undefined): string | null {
  if (!value) return null;
  const t = value.trim();
  if (!t || asIata(t) || t.length > 60) return null;
  if (/@|ltd|gmbh|inc\.|\bco\b|company|consignee|shipper/i.test(t)) return null;
  if (!/^[A-Za-z][A-Za-z .,'-]{1,58}$/.test(t)) return null;
  return t;
}

function routingCodes(routing: string | null): string[] {
  if (!routing) return [];
  const compact = routing.trim().toUpperCase();
  if (!/^[A-Z]{3}(?:\s*[-/]\s*[A-Z]{3})+$/.test(compact)) return [];
  return compact.split(/\s*[-/]\s*/);
}

function toIso(value: string | null | undefined): string | null {
  if (!value?.trim()) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function flightCode(value: string | null | undefined): string | null {
  if (!value) return null;
  const compact = value.trim().toUpperCase().replace(/\s+/g, '');
  return /^[A-Z]{2}\d{2,4}[A-Z]?$/.test(compact) ? compact : null;
}

function palletPiecesAndKg(pallets: unknown): { pieces: number; kg: number } {
  if (!Array.isArray(pallets)) return { pieces: 0, kg: 0 };
  let pieces = 0;
  let kg = 0;
  for (const row of pallets) {
    if (!row || typeof row !== 'object') continue;
    const p = row as { quantity?: unknown; weight?: unknown };
    const qty = Number(p.quantity) || 1;
    pieces += qty;
    kg += (Number(p.weight) || 0) * qty;
  }
  return { pieces, kg };
}

function piecesWord(packaging: string | null, count: number): string {
  const raw = (packaging || '').toLowerCase();
  const base = raw.includes('carton')
    ? 'carton'
    : raw.includes('box')
      ? 'box'
      : raw.includes('pallet')
        ? 'pallet'
        : 'piece';
  const word = count === 1 ? base : base === 'box' ? 'boxes' : `${base}s`;
  return `${count} ${word}`;
}

function safePiecesText(value: string | null): string | null {
  if (!value) return null;
  const t = value.trim().replace(/\s+/g, ' ');
  return SAFE_PIECES.test(t) ? t : null;
}

function sumCounts(text: string): number | null {
  const nums = [...text.matchAll(/\d+/g)].map((m) => Number(m[0]));
  const sum = nums.reduce((a, b) => a + b, 0);
  return sum > 0 ? sum : null;
}

function positiveKg(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  return Math.round(value * 1000) / 1000;
}

function milestoneKey(status: string): PublicAwbStatus | null {
  if (status === 'booked' || status === 'arrived' || status === 'delivered') return status;
  if (status === 'departed' || status === 'in_transit') return 'departed';
  return null;
}

function eventLabel(status: string): string | null {
  switch (status) {
    case 'booked':
      return 'Booked';
    case 'departed':
      return 'Departed';
    case 'in_transit':
      return 'In transit';
    case 'arrived':
      return 'Arrived';
    case 'delivered':
      return 'Delivered';
    case 'exception':
      return 'Exception';
    default:
      return null;
  }
}

function storedRank(status: string | null): number | null {
  switch (status) {
    case 'booked':
    case 'not_tracked':
      return RANK.booked;
    case 'departed':
    case 'in_transit':
      return RANK.departed;
    case 'arrived':
      return RANK.arrived;
    case 'delivered':
      return RANK.delivered;
    default:
      return null;
  }
}

function statusKeyAt(rank: number): PublicAwbStatus {
  if (rank >= RANK.delivered) return 'delivered';
  if (rank >= RANK.arrived) return 'arrived';
  if (rank >= RANK.departed) return 'departed';
  return 'booked';
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

const PARTY_PLACEHOLDER = /^(tbc|tba|n\/?a|na|-+|\.+|—|–|x)$/i;

/** Full party name. Drops blanks, TBC, and contact blobs (email or a pasted address). */
export function publicPartyName(value: string | null | undefined): string | null {
  const t = value?.replace(/\s+/g, ' ').trim() ?? '';
  if (!t || PARTY_PLACEHOLDER.test(t) || t.includes('@') || t.length > 80) return null;
  return t;
}

/** quotations.quotation_no. Live values are OMG plus 5 digits, e.g. OMG12030. */
export function publicOmgRef(value: string | null | undefined): string | null {
  const t = value?.trim().toUpperCase() ?? '';
  return /^OMG\d{4,8}$/.test(t) ? t : null;
}

export function publicShipperName(input: {
  booking_shipper: string | null;
  customer_name: string | null;
  company_name: string | null;
}): string | null {
  return (
    publicPartyName(input.booking_shipper) ??
    publicPartyName(input.customer_name) ??
    publicPartyName(input.company_name)
  );
}

export function publicConsigneeName(input: {
  consignee_name: string | null;
  booking_consignee: string | null;
}): string | null {
  return publicPartyName(input.consignee_name) ?? publicPartyName(input.booking_consignee);
}

function num(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

/** Copy only public columns off a quotations row. Drops parties, prices, and documents. */
export function publicInputFromRow(
  awbDisplay: string,
  row: Record<string, unknown>,
  history: unknown
): PublicAwbInput {
  const details =
    row.booking_details && typeof row.booking_details === 'object'
      ? (row.booking_details as Record<string, unknown>)
      : null;
  const freight =
    row.booking_air_freight && typeof row.booking_air_freight === 'object'
      ? (row.booking_air_freight as Record<string, unknown>)
      : null;
  const historyRows = Array.isArray(history) ? history : [];
  return {
    awb_display: awbDisplay,
    tracking_status: str(row.tracking_status),
    tracking_checked_at: str(row.tracking_checked_at),
    delivered_at: str(row.delivered_at),
    awb_origin: str(row.awb_origin),
    awb_destination: str(row.awb_destination),
    destination: str(row.destination),
    requested_destination: str(row.requested_destination),
    pallets: row.pallets ?? null,
    total_actual_weight: num(row.total_actual_weight),
    flight_no: str(freight?.flight_no),
    booking_origin: str(details?.origin),
    booking_destination: str(details?.destination),
    booking_routing: str(details?.routing),
    booking_pieces_text: str(details?.numberOfPieces),
    booking_packaging: str(details?.packaging),
    booking_net_weight: num(details?.netWeight),
    booking_shipper: str(details?.shipper),
    booking_consignee: str(details?.consignee),
    customer_name: str(row.customer_name),
    company_name: str(row.company_name),
    consignee_name: str(row.consignee_name),
    quotation_no: str(row.quotation_no),
    history: historyRows.map((item) => {
      const h = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
      return {
        status: str(h.status),
        checked_at: str(h.checked_at),
        created_at: str(h.created_at),
      };
    }),
  };
}

export function buildPublicAwbStatus(input: PublicAwbInput): PublicAwbFound {
  const chain = routingCodes(input.booking_routing);
  const originCode = asIata(input.awb_origin) || asIata(input.booking_origin) || chain[0] || null;
  const airlineDest = asIata(input.awb_destination);
  const customerCode =
    asIata(input.requested_destination) || asIata(input.destination) || asIata(input.booking_destination);
  const customerName =
    placeName(input.requested_destination) || placeName(input.destination) || placeName(input.booking_destination);
  const routingFinal = chain.length >= 3 ? chain[chain.length - 1] : null;
  const destCode = airlineDest || customerCode || (chain.length >= 2 ? chain[chain.length - 1] : null);
  let finalCode: string | null = null;
  if (airlineDest && customerCode && customerCode !== airlineDest) finalCode = customerCode;
  else if (airlineDest && routingFinal && routingFinal !== airlineDest) finalCode = routingFinal;
  if (finalCode === destCode) finalCode = null;

  const origin: PublicPlace = { code: originCode, name: placeName(input.booking_origin) };
  const destination: PublicPlace = {
    code: destCode,
    name:
      customerName && (customerCode === destCode || (!customerCode && !airlineDest)) ? customerName : null,
  };
  const final_destination: PublicPlace | null = finalCode
    ? {
        code: finalCode,
        name: customerName && customerCode === finalCode ? customerName : null,
      }
    : null;

  const stored = input.tracking_status || 'not_tracked';
  let rank = storedRank(stored);
  if (stored === 'exception') {
    rank = null;
    for (const row of input.history) {
      const r = storedRank(row.status);
      if (r != null && (rank == null || r > rank)) rank = r;
    }
  }
  const status: PublicAwbStatus = rank == null ? 'booked' : statusKeyAt(rank);
  const status_label =
    stored === 'exception' ? 'Exception' : stored === 'in_transit' ? 'In transit' : MILESTONE_LABEL[status];

  const earliest = new Map<PublicAwbStatus, string>();
  const history: PublicHistoryEvent[] = [];
  for (const row of input.history) {
    const label = row.status ? eventLabel(row.status) : null;
    const time = toIso(row.checked_at) || toIso(row.created_at);
    if (!label || !time) continue;
    history.push({
      time,
      event_label: label,
      location_code: null,
      location_name: null,
      flight: null,
    });
    const key = row.status ? milestoneKey(row.status) : null;
    if (key && (!earliest.has(key) || time < earliest.get(key)!)) earliest.set(key, time);
  }
  const deliveredTime = toIso(input.delivered_at);
  if (deliveredTime) {
    const prev = earliest.get('delivered');
    if (!prev || deliveredTime < prev) earliest.set('delivered', deliveredTime);
  }

  history.sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : 0));

  const milestones: PublicMilestone[] = PUBLIC_AWB_STATUSES.map((key) => {
    const place = key === 'arrived' || key === 'delivered' ? destination : origin;
    const done = key !== 'received' && rank != null && rank >= RANK[key];
    return {
      key,
      label: MILESTONE_LABEL[key],
      done,
      time: done ? earliest.get(key) ?? null : null,
      location_code: place.code,
      location_name: place.name,
    };
  });

  const savedPieces = safePiecesText(input.booking_pieces_text);
  const fromPallets = palletPiecesAndKg(input.pallets);
  const pieces = savedPieces ? sumCounts(savedPieces) : fromPallets.pieces > 0 ? fromPallets.pieces : null;
  const pieces_text = savedPieces || (pieces != null ? piecesWord(input.booking_packaging, pieces) : null);
  const weight_kg =
    positiveKg(fromPallets.kg) || positiveKg(input.total_actual_weight) || positiveKg(input.booking_net_weight);

  return {
    found: true,
    awb: input.awb_display,
    status,
    status_label,
    origin,
    destination,
    final_destination,
    flight: flightCode(input.flight_no),
    pieces,
    pieces_text,
    weight_kg,
    shipper_name: publicShipperName(input),
    consignee_name: publicConsigneeName(input),
    omg_ref: publicOmgRef(input.quotation_no),
    milestones,
    history: history.slice(0, PUBLIC_HISTORY_LIMIT),
    last_synced_at: toIso(input.tracking_checked_at),
  };
}
