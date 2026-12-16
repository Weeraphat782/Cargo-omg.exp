import assert from 'node:assert/strict';
import {
  AWB_NOT_FOUND_MESSAGE,
  PUBLIC_AWB_STATUSES,
  PUBLIC_HISTORY_LIMIT,
  buildPublicAwbStatus,
  consumeRateLimit,
  isPublicAwbOriginAllowed,
  parsePublicAwb,
  publicAwbCorsHeaders,
  publicAwbRateLimitPerMin,
  publicInputFromRow,
  type PublicAwbInput,
} from '../src/lib/awb-tracking/public-status';

const valid = parsePublicAwb('217-1130 0004');
assert.equal(valid.ok, true);
if (valid.ok) {
  assert.equal(valid.digits, '21711300004');
  assert.equal(valid.display, '217-11300004');
}
assert.equal(parsePublicAwb('21711300004').ok, true);
assert.equal(parsePublicAwb('217-11300004').ok, true);

for (const bad of ['', '217-11300005', '217-1130000', 'ABC-11300004', '217-11300004x']) {
  const parsed = parsePublicAwb(bad);
  assert.equal(parsed.ok, false);
  if (!parsed.ok) assert.equal(parsed.error, 'invalid_awb');
}

assert.equal(publicAwbRateLimitPerMin({}), 30);
assert.equal(publicAwbRateLimitPerMin({ PUBLIC_AWB_RATE_LIMIT_PER_MIN: '12' }), 12);

let stamps: number[] = [];
const t0 = 1_700_000_000_000;
for (let i = 0; i < 30; i++) {
  const step = consumeRateLimit(stamps, t0 + i, 30);
  assert.equal(step.allowed, true);
  stamps = step.timestamps;
}
const blocked = consumeRateLimit(stamps, t0 + 30, 30);
assert.equal(blocked.allowed, false);
assert.ok(blocked.retryAfterSec >= 1);
const later = consumeRateLimit(blocked.timestamps, t0 + 60_000, 30);
assert.equal(later.allowed, true);

assert.equal(isPublicAwbOriginAllowed('https://www.omgexp.com', {}), true);
assert.equal(isPublicAwbOriginAllowed('https://omgexp.com', {}), true);
assert.equal(isPublicAwbOriginAllowed('http://localhost:4321', {}), true);
assert.equal(isPublicAwbOriginAllowed('http://127.0.0.1:3000', {}), true);
assert.equal(isPublicAwbOriginAllowed('https://evil.example', {}), false);
assert.equal(isPublicAwbOriginAllowed(null, {}), false);
assert.equal(
  isPublicAwbOriginAllowed('https://preview.example', {
    PUBLIC_AWB_ALLOWED_ORIGINS: 'https://preview.example, https://other.example',
  }),
  true
);
assert.equal(
  isPublicAwbOriginAllowed('https://cargo-website-astro-git-main-team.vercel.app', {
    PUBLIC_AWB_VERCEL_PROJECT: 'cargo-website-astro',
  }),
  true
);
assert.equal(
  isPublicAwbOriginAllowed('https://other-app.vercel.app', {
    PUBLIC_AWB_VERCEL_PROJECT: 'cargo-website-astro',
  }),
  false
);
const cors = publicAwbCorsHeaders('https://omgexp.com', {});
assert.equal(cors['Access-Control-Allow-Origin'], 'https://omgexp.com');
assert.match(cors['Access-Control-Allow-Methods'], /GET/);
assert.equal(publicAwbCorsHeaders('https://evil.example', {})['Access-Control-Allow-Origin'], undefined);

const base = (overrides: Partial<PublicAwbInput> = {}): PublicAwbInput => ({
  awb_display: '217-11300004',
  tracking_status: 'in_transit',
  tracking_checked_at: '2026-12-15T01:00:00.000Z',
  delivered_at: null,
  awb_origin: 'BKK',
  awb_destination: 'ZRH',
  destination: 'PRG',
  requested_destination: null,
  pallets: [
    { quantity: 5, weight: 200 },
    { quantity: 1, weight: 200 },
  ],
  total_actual_weight: 80,
  flight_no: 'tg 970',
  booking_origin: null,
  booking_destination: null,
  booking_routing: 'BKK-ZRH-PRG',
  booking_pieces_text: '72 cartons / 5 pallets',
  booking_packaging: 'carton',
  booking_net_weight: null,
  booking_shipper: null,
  booking_consignee: null,
  customer_name: 'Siranon Kakham',
  company_name: 'HYPERSEEDS CO.,LTD',
  consignee_name: 'Medicroots GmbH',
  quotation_no: 'OMG12030',
  history: [
    { status: 'booked', checked_at: '2026-12-14T02:00:00.000Z', created_at: null },
    { status: 'in_transit', checked_at: '2026-12-15T01:00:00.000Z', created_at: null },
    { status: 'not_tracked', checked_at: '2026-12-13T00:00:00.000Z', created_at: null },
  ],
  ...overrides,
});

const body = buildPublicAwbStatus(base());
assert.equal(body.found, true);
assert.equal(body.awb, '217-11300004');
assert.equal(body.status, 'departed');
assert.equal(body.status_label, 'In transit');
assert.deepEqual(body.origin, { code: 'BKK', name: null });
assert.deepEqual(body.destination, { code: 'ZRH', name: null });
assert.deepEqual(body.final_destination, { code: 'PRG', name: null });
assert.equal(body.flight, 'TG970');
assert.equal(body.pieces, 77);
assert.equal(body.pieces_text, '72 cartons / 5 pallets');
assert.equal(body.weight_kg, 1200);
assert.equal(body.shipper_name, 'Siranon Kakham');
assert.equal(body.consignee_name, 'Medicroots GmbH');
assert.equal(body.omg_ref, 'OMG12030');
assert.equal(body.last_synced_at, '2026-12-15T01:00:00.000Z');
assert.deepEqual(
  body.milestones.map((m) => m.key),
  [...PUBLIC_AWB_STATUSES]
);
const byKey = Object.fromEntries(body.milestones.map((m) => [m.key, m]));
assert.equal(byKey.booked.done, true);
assert.equal(byKey.booked.time, '2026-12-14T02:00:00.000Z');
assert.equal(byKey.booked.location_code, 'BKK');
assert.equal(byKey.received, undefined);
assert.equal(byKey.departed.done, true);
assert.equal(byKey.departed.time, '2026-12-15T01:00:00.000Z');
assert.equal(byKey.arrived.done, false);
assert.equal(byKey.arrived.location_code, 'ZRH');
assert.equal(body.history.length, 2);
assert.equal(body.history[0].event_label, 'In transit');
assert.equal(body.history[0].time, '2026-12-15T01:00:00.000Z');
assert.equal(body.history[0].location_code, null);
assert.equal(body.history[0].flight, null);
assert.equal(body.history[1].event_label, 'Booked');
assert.equal(JSON.stringify(body).includes('not_tracked'), false);

const samePlace = buildPublicAwbStatus(
  base({
    destination: 'ZRH',
    booking_routing: 'BKK-ZRH',
    booking_pieces_text: null,
    booking_packaging: 'pallet',
    pallets: [{ quantity: 5, weight: 10 }],
  })
);
assert.equal(samePlace.final_destination, null);
assert.equal(samePlace.pieces, 5);
assert.equal(samePlace.pieces_text, '5 pallets');
assert.equal(samePlace.weight_kg, 50);

const waiting = buildPublicAwbStatus(
  base({
    tracking_status: 'not_tracked',
    tracking_checked_at: null,
    awb_destination: null,
    destination: 'Switzerland',
    booking_routing: null,
    booking_pieces_text: null,
    pallets: [],
    total_actual_weight: null,
    flight_no: 'not a flight',
    history: [],
  })
);
assert.equal(waiting.status, 'booked');
assert.equal(waiting.status_label, 'Booked');
assert.equal(waiting.milestones.filter((m) => m.done).length, 1);
assert.equal(waiting.milestones[0].time, null);
assert.equal(waiting.last_synced_at, null);
assert.equal(waiting.flight, null);
assert.equal(waiting.pieces, null);
assert.equal(waiting.weight_kg, null);
assert.deepEqual(waiting.destination, { code: null, name: 'Switzerland' });
assert.equal(waiting.final_destination, null);

const delivered = buildPublicAwbStatus(
  base({
    tracking_status: 'delivered',
    delivered_at: '2026-12-16T08:00:00.000Z',
    history: [{ status: 'delivered', checked_at: '2026-12-16T09:00:00.000Z', created_at: null }],
  })
);
assert.equal(delivered.status, 'delivered');
const receivedStored = buildPublicAwbStatus(base({ tracking_status: 'received', history: [] }));
assert.equal(receivedStored.status, 'booked');
assert.equal(receivedStored.status_label, 'Booked');
assert.equal(receivedStored.milestones.some((m) => m.key === 'received'), false);

assert.equal(delivered.milestones.some((m) => m.key === 'received'), false);
assert.deepEqual(
  delivered.milestones.map((m) => m.key),
  ['booked', 'departed', 'arrived', 'delivered']
);
assert.equal(delivered.milestones.find((m) => m.key === 'delivered')?.done, true);
assert.equal(delivered.milestones.find((m) => m.key === 'delivered')?.time, '2026-12-16T08:00:00.000Z');

const exception = buildPublicAwbStatus(
  base({
    tracking_status: 'exception',
    history: [{ status: 'arrived', checked_at: '2026-12-15T12:00:00.000Z', created_at: null }],
  })
);
assert.equal(exception.status, 'arrived');
assert.equal(exception.status_label, 'Exception');
assert.equal(exception.milestones.find((m) => m.key === 'arrived')?.done, true);
assert.equal(exception.milestones.find((m) => m.key === 'delivered')?.done, false);

const many = buildPublicAwbStatus(
  base({
    history: Array.from({ length: PUBLIC_HISTORY_LIMIT + 1 }, (_, i) => ({
      status: 'departed',
      checked_at: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
      created_at: null,
    })),
  })
);
assert.equal(many.history.length, PUBLIC_HISTORY_LIMIT);
assert.equal(many.history[0].time > many.history[many.history.length - 1].time, true);
assert.equal(many.milestones.find((m) => m.key === 'departed')?.time, '2026-01-01T00:00:00.000Z');

const explicitShipper = buildPublicAwbStatus(
  base({
    booking_shipper: 'World Pharma Solutions Co.,Ltd',
    customer_name: 'TBC',
    company_name: 'Lagom Pharmatech S.R.O.',
    consignee_name: null,
    booking_consignee: 'CZW PHARMA s.r.o.',
    quotation_no: 'omg11043',
  })
);
assert.equal(explicitShipper.shipper_name, 'World Pharma Solutions Co.,Ltd');
assert.equal(explicitShipper.consignee_name, 'CZW PHARMA s.r.o.');
assert.equal(explicitShipper.omg_ref, 'OMG11043');

const companyFallback = buildPublicAwbStatus(
  base({
    booking_shipper: null,
    customer_name: 'TBC',
    company_name: 'HYPERSEEDS CO.,LTD',
    consignee_name: '',
    booking_consignee:
      'Unter Sagi 6, CH-6362 Stansstad, Switzerland. Tel +41 41 340 05 55, cannabis@pharmaserv.com. EORI CHE-103.608.948',
    quotation_no: 'not-an-omg',
  })
);
assert.equal(companyFallback.shipper_name, 'HYPERSEEDS CO.,LTD');
assert.equal(companyFallback.consignee_name, null);
assert.equal(companyFallback.omg_ref, null);

const leaked = publicInputFromRow(
  '217-11300004',
  {
    tracking_status: 'booked',
    tracking_checked_at: '2026-12-15T01:00:00.000Z',
    customer_name: 'Secret Customer',
    consignee_name: 'ACME GmbH',
    company_name: 'Secret Shipper',
    chargeable_weight: 999,
    manual_chargeable_weight: 999,
    total_freight_cost: 12345,
    total_actual_weight: 80,
    delivery_notify_emails: ['a@b.com'],
    booking_details: {
      consignee: 'ACME GmbH',
      shipper: 'Secret Shipper',
      numberOfPieces: '5 Pallets',
      netWeight: 80,
    },
    booking_air_freight: { flight_no: 'TG970', remarks: 'call consignee ACME', chargeable_weight_kg: 999 },
    pallets: [],
  },
  [{ status: 'booked', checked_at: '2026-12-14T02:00:00.000Z', raw_text: 'Delivered to ACME GmbH', source_url: 'https://secret' }]
);
const publicBody = buildPublicAwbStatus(leaked);
const serialized = JSON.stringify(publicBody);
assert.equal(publicBody.shipper_name, 'Secret Shipper');
assert.equal(publicBody.consignee_name, 'ACME GmbH');
for (const secret of ['a@b.com', '12345', 'chargeable', 'raw_text', 'cannabis@']) {
  assert.equal(serialized.includes(secret), false, secret);
}
assert.equal(publicBody.weight_kg, 80);
assert.equal(publicBody.flight, 'TG970');
assert.equal(publicBody.pieces_text, '5 Pallets');
assert.deepEqual(Object.keys(publicBody).sort(), [
  'awb',
  'consignee_name',
  'destination',
  'final_destination',
  'flight',
  'found',
  'history',
  'last_synced_at',
  'milestones',
  'omg_ref',
  'origin',
  'pieces',
  'pieces_text',
  'shipper_name',
  'status',
  'status_label',
  'weight_kg',
].sort());

assert.match(AWB_NOT_FOUND_MESSAGE, /24 hours/);

console.log('verify-public-awb-status: ok');
