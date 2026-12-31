-- Starting data for the TEST site only (APP_STAGE=test): the menu, prices, team hours and salon
-- settings, copied from the live site on 30 Dec 2026. No clients, appointments, payments or logins.
-- start.sh loads it on every start; it does nothing once the test database has services.
DO $seed$
BEGIN
  IF EXISTS (SELECT 1 FROM "Service") THEN RETURN; END IF;
  INSERT INTO "SalonSettings" SELECT * FROM json_populate_recordset(NULL::"SalonSettings", $json$[
 {
  "id": "primary",
  "name": "Black Rococco",
  "phone": "3326553522",
  "locale": "es-MX",
  "address": "Calz. de las Palmas 260-A, Granja, 45010 Zapopan, Jal.",
  "currency": "MXN",
  "timezone": "America/Mexico_City",
  "whatsapp": "3326553522",
  "aboutText": null,
  "createdAt": "2026-12-26T00:18:31.806",
  "heroTitle": null,
  "instagram": "black.rococo",
  "updatedAt": "2026-12-28T19:39:35.88",
  "aboutTitle": null,
  "depositMode": "PERCENT",
  "homeContent": null,
  "reviewsOpen": true,
  "slotMinutes": 30,
  "depositSmart": false,
  "googleRating": 4.9,
  "heroSubtitle": null,
  "heroPhotoPath": null,
  "aboutPhotoPath": null,
  "depositPercent": 30,
  "heroPhotoWidth": null,
  "manicureTables": null,
  "minLeadMinutes": 60,
  "pedicureChairs": null,
  "aboutPhotoWidth": null,
  "heroPhotoHeight": null,
  "aboutPhotoHeight": null,
  "announcementLink": null,
  "announcementText": null,
  "googleReviewsUrl": "https://www.google.com/maps/place/?q=place_id:ChIJSY11cUCvKIQRM3uzYs56hI0",
  "announcementUntil": null,
  "bufferBeforeClose": true,
  "depositFixedCents": 0,
  "googleReviewCount": 23,
  "bookingHorizonDays": 90,
  "instagramFollowers": null,
  "paymentHoldMinutes": 60,
  "depositSmartMinutes": 90,
  "cancellationCutoffHours": 48,
  "customerLoginCodeMinutes": 10,
  "manualPaymentInstructions": "El salón te enviará por WhatsApp los datos para depositar el anticipo."
 }
]$json$) ON CONFLICT DO NOTHING;
  INSERT INTO "ServiceCategory" SELECT * FROM json_populate_recordset(NULL::"ServiceCategory", $json$[
 {
  "id": "cmy6h8sq4000el901vxld69h5",
  "name": "Manos",
  "parentId": null,
  "sortOrder": 10,
  "active": true,
  "createdAt": "2026-12-27T23:26:10.54",
  "updatedAt": "2026-12-27T23:26:10.54",
  "area": "HANDS"
 },
 {
  "id": "cmy6h90kd000fl9010xs0e1nu",
  "name": "Pies",
  "parentId": null,
  "sortOrder": 20,
  "active": true,
  "createdAt": "2026-12-27T23:26:20.702",
  "updatedAt": "2026-12-27T23:26:20.702",
  "area": "FEET"
 }
]$json$) ON CONFLICT DO NOTHING;
  INSERT INTO "ServiceSubcategory" SELECT * FROM json_populate_recordset(NULL::"ServiceSubcategory", $json$[
 {
  "id": "cmy6h9nak000hl9016clofmb3",
  "name": "Manicura rusa",
  "sortOrder": 20,
  "active": true,
  "createdAt": "2026-12-27T23:26:50.156",
  "updatedAt": "2026-12-27T23:26:50.156"
 },
 {
  "id": "cmy6h9pk8000il901c6ktrwc7",
  "name": "Gelish",
  "sortOrder": 30,
  "active": true,
  "createdAt": "2026-12-27T23:26:53.096",
  "updatedAt": "2026-12-27T23:26:53.096"
 },
 {
  "id": "cmy6h9wtc000ll901lhlvpg2j",
  "name": "Pedicura",
  "sortOrder": 60,
  "active": true,
  "createdAt": "2026-12-27T23:27:02.496",
  "updatedAt": "2026-12-27T23:27:02.496"
 }
]$json$) ON CONFLICT DO NOTHING;
  INSERT INTO "Service" SELECT * FROM json_populate_recordset(NULL::"Service", $json$[
 {
  "id": "cmy6hb7k6000pl901h4aadeg3",
  "name": "Manicura rusa en seco",
  "description": "Limpieza profunda de cutícula con torno y esmaltado ultrafino.",
  "priceCents": 45000,
  "durationMinutes": 75,
  "depositCents": 0,
  "active": true,
  "createdAt": "2026-12-27T23:28:03.078",
  "updatedAt": "2026-12-27T23:28:03.078",
  "sortOrder": 20,
  "categoryId": "cmy6h8sq4000el901vxld69h5",
  "subcategoryId": "cmy6h9nak000hl9016clofmb3",
  "archivedAt": null,
  "bufferMinutes": 0,
  "parallelOk": true,
  "stage": 2,
  "rebookDays": null
 },
 {
  "id": "cmy6hbn0w000rl901a0asfa6v",
  "name": "Manicura rusa con gelish",
  "description": "Manicura rusa en seco con gelish de larga duración.",
  "priceCents": 55000,
  "durationMinutes": 90,
  "depositCents": 0,
  "active": true,
  "createdAt": "2026-12-27T23:28:23.096",
  "updatedAt": "2026-12-27T23:28:23.096",
  "sortOrder": 30,
  "categoryId": "cmy6h8sq4000el901vxld69h5",
  "subcategoryId": "cmy6h9nak000hl9016clofmb3",
  "archivedAt": null,
  "bufferMinutes": 0,
  "parallelOk": true,
  "stage": 2,
  "rebookDays": 21
 },
 {
  "id": "cmy6hbxq0000tl901cjudc3s8",
  "name": "Gelish liso",
  "description": "Gelish en un solo tono, brillo intenso por semanas.",
  "priceCents": 35000,
  "durationMinutes": 60,
  "depositCents": 0,
  "active": true,
  "createdAt": "2026-12-27T23:28:36.984",
  "updatedAt": "2026-12-27T23:28:36.984",
  "sortOrder": 40,
  "categoryId": "cmy6h8sq4000el901vxld69h5",
  "subcategoryId": "cmy6h9pk8000il901c6ktrwc7",
  "archivedAt": null,
  "bufferMinutes": 0,
  "parallelOk": true,
  "stage": 2,
  "rebookDays": 21
 },
 {
  "id": "cmy6hc7ls000vl901cuxzcdmv",
  "name": "Gelish con diseño",
  "description": "Gelish con francés, baby boomer o diseño a mano alzada.",
  "priceCents": 45000,
  "durationMinutes": 75,
  "depositCents": 0,
  "active": true,
  "createdAt": "2026-12-27T23:28:49.792",
  "updatedAt": "2026-12-27T23:28:49.792",
  "sortOrder": 50,
  "categoryId": "cmy6h8sq4000el901vxld69h5",
  "subcategoryId": "cmy6h9pk8000il901c6ktrwc7",
  "archivedAt": null,
  "bufferMinutes": 0,
  "parallelOk": true,
  "stage": 2,
  "rebookDays": 21
 },
 {
  "id": "cmy6hdf4l0013l901lj9ldpsq",
  "name": "Pedicura spa",
  "description": "Exfoliación, mascarilla, masaje relajante y esmaltado.",
  "priceCents": 55000,
  "durationMinutes": 75,
  "depositCents": 0,
  "active": true,
  "createdAt": "2026-12-27T23:29:46.197",
  "updatedAt": "2026-12-27T23:29:46.197",
  "sortOrder": 10,
  "categoryId": "cmy6h90kd000fl9010xs0e1nu",
  "subcategoryId": "cmy6h9wtc000ll901lhlvpg2j",
  "archivedAt": null,
  "bufferMinutes": 0,
  "parallelOk": true,
  "stage": 2,
  "rebookDays": null
 },
 {
  "id": "cmy6hdnzg0015l9015ri5r2jf",
  "name": "Pedicura con gelish",
  "description": "Pedicura completa con gelish que dura hasta cuatro semanas.",
  "priceCents": 48000,
  "durationMinutes": 60,
  "depositCents": 0,
  "active": true,
  "createdAt": "2026-12-27T23:29:57.676",
  "updatedAt": "2026-12-27T23:29:57.676",
  "sortOrder": 20,
  "categoryId": "cmy6h90kd000fl9010xs0e1nu",
  "subcategoryId": "cmy6h9wtc000ll901lhlvpg2j",
  "archivedAt": null,
  "bufferMinutes": 0,
  "parallelOk": true,
  "stage": 2,
  "rebookDays": 21
 },
 {
  "id": "cmy6hch30000xl901p3ybjy4z",
  "name": "Manicura spa con parafina",
  "description": "Exfoliación, baño de parafina, masaje y esmaltado.",
  "priceCents": 38000,
  "durationMinutes": 60,
  "depositCents": 0,
  "active": true,
  "createdAt": "2026-12-27T23:29:02.075",
  "updatedAt": "2026-12-27T23:29:02.075",
  "sortOrder": 60,
  "categoryId": "cmy6h8sq4000el901vxld69h5",
  "subcategoryId": null,
  "archivedAt": null,
  "bufferMinutes": 0,
  "parallelOk": true,
  "stage": 2,
  "rebookDays": null
 },
 {
  "id": "cmy6hcvlt000zl901aply0hk9",
  "name": "Uñas acrílicas",
  "description": "Set completo de acrílico con la forma y el largo que elijas.",
  "priceCents": 75000,
  "durationMinutes": 120,
  "depositCents": 0,
  "active": true,
  "createdAt": "2026-12-27T23:29:20.896",
  "updatedAt": "2026-12-27T23:29:20.896",
  "sortOrder": 70,
  "categoryId": "cmy6h8sq4000el901vxld69h5",
  "subcategoryId": null,
  "archivedAt": null,
  "bufferMinutes": 0,
  "parallelOk": true,
  "stage": 2,
  "rebookDays": null
 }
]$json$) ON CONFLICT DO NOTHING;
  INSERT INTO "ServiceExtra" SELECT * FROM json_populate_recordset(NULL::"ServiceExtra", $json$[
 {
  "id": "cmy6l562v0000m80133xljz82",
  "name": "Retiro de gel",
  "description": "Si traes gel o acrílico de otro salón",
  "priceCents": 15000,
  "durationMinutes": 30,
  "active": true,
  "sortOrder": 10,
  "wholeVisit": false,
  "createdAt": "2026-12-28T01:15:19.687",
  "updatedAt": "2026-12-28T01:15:19.687"
 },
 {
  "id": "cmy6l5np90001m801qtgb1ax8",
  "name": "Diseño a mano alzada",
  "description": null,
  "priceCents": 10000,
  "durationMinutes": 15,
  "active": true,
  "sortOrder": 20,
  "wholeVisit": false,
  "createdAt": "2026-12-28T01:15:42.524",
  "updatedAt": "2026-12-28T01:15:42.524"
 },
 {
  "id": "cmy6l76ne0005m8012618kmj8",
  "name": "Vino o Otro Alcohol",
  "description": "Vino, Tequila, Mezcal",
  "priceCents": 6000,
  "durationMinutes": 0,
  "active": true,
  "sortOrder": 60,
  "wholeVisit": true,
  "createdAt": "2026-12-28T01:16:53.738",
  "updatedAt": "2026-12-28T04:28:57.701"
 },
 {
  "id": "cmy6s95zh000jk3017ec166zu",
  "name": "Headache relief",
  "description": "Headache relief",
  "priceCents": 10000,
  "durationMinutes": 0,
  "active": true,
  "sortOrder": 70,
  "wholeVisit": true,
  "createdAt": "2026-12-28T04:34:23.476",
  "updatedAt": "2026-12-28T04:34:23.476"
 }
]$json$) ON CONFLICT DO NOTHING;
  INSERT INTO "ServiceExtraLink" SELECT * FROM json_populate_recordset(NULL::"ServiceExtraLink", $json$[
 {
  "extraId": "cmy6l562v0000m80133xljz82",
  "serviceId": "cmy6hb7k6000pl901h4aadeg3"
 },
 {
  "extraId": "cmy6l562v0000m80133xljz82",
  "serviceId": "cmy6hbn0w000rl901a0asfa6v"
 },
 {
  "extraId": "cmy6l562v0000m80133xljz82",
  "serviceId": "cmy6hbxq0000tl901cjudc3s8"
 },
 {
  "extraId": "cmy6l562v0000m80133xljz82",
  "serviceId": "cmy6hc7ls000vl901cuxzcdmv"
 },
 {
  "extraId": "cmy6l562v0000m80133xljz82",
  "serviceId": "cmy6hch30000xl901p3ybjy4z"
 },
 {
  "extraId": "cmy6l562v0000m80133xljz82",
  "serviceId": "cmy6hcvlt000zl901aply0hk9"
 },
 {
  "extraId": "cmy6l5np90001m801qtgb1ax8",
  "serviceId": "cmy6hbn0w000rl901a0asfa6v"
 },
 {
  "extraId": "cmy6l5np90001m801qtgb1ax8",
  "serviceId": "cmy6hbxq0000tl901cjudc3s8"
 },
 {
  "extraId": "cmy6l5np90001m801qtgb1ax8",
  "serviceId": "cmy6hdnzg0015l9015ri5r2jf"
 }
]$json$) ON CONFLICT DO NOTHING;
  INSERT INTO "ServiceBundle" SELECT * FROM json_populate_recordset(NULL::"ServiceBundle", $json$[
 {
  "id": "cmy6hed3d0016l901718t7vhh",
  "name": "Spa manos y pies",
  "description": "Manicura spa con parafina y pedicura spa, al mismo tiempo con dos especialistas.",
  "priceCents": 85000,
  "sortOrder": 10,
  "active": true,
  "createdAt": "2026-12-27T23:30:30.216",
  "updatedAt": "2026-12-27T23:30:30.216"
 },
 {
  "id": "cmy6hewh50017l901r1eefjum",
  "name": "Gelish manos y pies",
  "description": "Gelish liso en manos y pedicura con gelish, al mismo tiempo.",
  "priceCents": 75000,
  "sortOrder": 20,
  "active": true,
  "createdAt": "2026-12-27T23:30:55.337",
  "updatedAt": "2026-12-27T23:30:55.337"
 },
 {
  "id": "cmy6hf8bj0018l901wdcrcfvk",
  "name": "Novia",
  "description": "Uñas acrílicas y pedicura spa para tu evento, al mismo tiempo.",
  "priceCents": 125000,
  "sortOrder": 30,
  "active": true,
  "createdAt": "2026-12-27T23:31:10.667",
  "updatedAt": "2026-12-27T23:31:10.667"
 }
]$json$) ON CONFLICT DO NOTHING;
  INSERT INTO "ServiceBundleItem" SELECT * FROM json_populate_recordset(NULL::"ServiceBundleItem", $json$[
 {
  "bundleId": "cmy6hed3d0016l901718t7vhh",
  "serviceId": "cmy6hch30000xl901p3ybjy4z",
  "position": 0
 },
 {
  "bundleId": "cmy6hed3d0016l901718t7vhh",
  "serviceId": "cmy6hdf4l0013l901lj9ldpsq",
  "position": 1
 },
 {
  "bundleId": "cmy6hewh50017l901r1eefjum",
  "serviceId": "cmy6hbxq0000tl901cjudc3s8",
  "position": 0
 },
 {
  "bundleId": "cmy6hewh50017l901r1eefjum",
  "serviceId": "cmy6hdnzg0015l9015ri5r2jf",
  "position": 1
 },
 {
  "bundleId": "cmy6hf8bj0018l901wdcrcfvk",
  "serviceId": "cmy6hcvlt000zl901aply0hk9",
  "position": 0
 },
 {
  "bundleId": "cmy6hf8bj0018l901wdcrcfvk",
  "serviceId": "cmy6hdf4l0013l901lj9ldpsq",
  "position": 1
 }
]$json$) ON CONFLICT DO NOTHING;
  INSERT INTO "MenuTranslation" SELECT * FROM json_populate_recordset(NULL::"MenuTranslation", $json$[
 {
  "entityId": "cmy6h8sq4000el901vxld69h5",
  "kind": "category",
  "name": "Hands",
  "description": null,
  "updatedAt": "2026-12-29T02:10:05.555"
 },
 {
  "entityId": "cmy6h90kd000fl9010xs0e1nu",
  "kind": "category",
  "name": "Feet",
  "description": null,
  "updatedAt": "2026-12-29T02:10:05.555"
 },
 {
  "entityId": "cmy6h9nak000hl9016clofmb3",
  "kind": "subcategory",
  "name": "Russian manicure",
  "description": null,
  "updatedAt": "2026-12-29T02:10:05.555"
 },
 {
  "entityId": "cmy6h9pk8000il901c6ktrwc7",
  "kind": "subcategory",
  "name": "Gel polish",
  "description": null,
  "updatedAt": "2026-12-29T02:10:05.555"
 },
 {
  "entityId": "cmy6h9wtc000ll901lhlvpg2j",
  "kind": "subcategory",
  "name": "Pedicure",
  "description": null,
  "updatedAt": "2026-12-29T02:10:05.555"
 },
 {
  "entityId": "cmy6hb7k6000pl901h4aadeg3",
  "kind": "service",
  "name": "Russian dry manicure",
  "description": "Deep cuticle cleaning with an e-file and an ultra-thin polish.",
  "updatedAt": "2026-12-29T02:10:05.555"
 },
 {
  "entityId": "cmy6hbn0w000rl901a0asfa6v",
  "kind": "service",
  "name": "Russian manicure with gel polish",
  "description": "Russian dry manicure with long-lasting gel polish.",
  "updatedAt": "2026-12-29T02:10:05.555"
 },
 {
  "entityId": "cmy6hbxq0000tl901cjudc3s8",
  "kind": "service",
  "name": "Plain gel polish",
  "description": "Gel polish in a single shade, with a high shine for weeks.",
  "updatedAt": "2026-12-29T02:10:05.555"
 },
 {
  "entityId": "cmy6hc7ls000vl901cuxzcdmv",
  "kind": "service",
  "name": "Gel polish with design",
  "description": "Gel polish with French tips, baby boomer or freehand design.",
  "updatedAt": "2026-12-29T02:10:05.555"
 },
 {
  "entityId": "cmy6hdf4l0013l901lj9ldpsq",
  "kind": "service",
  "name": "Spa pedicure",
  "description": "Exfoliation, mask, relaxing massage and polish.",
  "updatedAt": "2026-12-29T02:10:05.555"
 },
 {
  "entityId": "cmy6hdnzg0015l9015ri5r2jf",
  "kind": "service",
  "name": "Pedicure with gel polish",
  "description": "A full pedicure with gel polish that lasts up to four weeks.",
  "updatedAt": "2026-12-29T02:10:05.555"
 },
 {
  "entityId": "cmy6hch30000xl901p3ybjy4z",
  "kind": "service",
  "name": "Spa manicure with paraffin",
  "description": "Exfoliation, paraffin bath, massage and polish.",
  "updatedAt": "2026-12-29T02:10:05.555"
 },
 {
  "entityId": "cmy6hcvlt000zl901aply0hk9",
  "kind": "service",
  "name": "Acrylic nails",
  "description": "A full acrylic set in the shape and length you choose.",
  "updatedAt": "2026-12-29T02:10:05.555"
 },
 {
  "entityId": "cmy6hed3d0016l901718t7vhh",
  "kind": "bundle",
  "name": "Spa hands and feet",
  "description": "Spa manicure with paraffin and spa pedicure, at the same time with two specialists.",
  "updatedAt": "2026-12-29T02:10:05.555"
 },
 {
  "entityId": "cmy6hewh50017l901r1eefjum",
  "kind": "bundle",
  "name": "Gel polish hands and feet",
  "description": "Plain gel polish on hands and a pedicure with gel polish, at the same time.",
  "updatedAt": "2026-12-29T02:10:05.555"
 },
 {
  "entityId": "cmy6hf8bj0018l901wdcrcfvk",
  "kind": "bundle",
  "name": "Bridal",
  "description": "Acrylic nails and a spa pedicure for your event, at the same time.",
  "updatedAt": "2026-12-29T02:10:05.555"
 },
 {
  "entityId": "cmy6l562v0000m80133xljz82",
  "kind": "extra",
  "name": "Gel removal",
  "description": "If you come with gel or acrylic from another salon",
  "updatedAt": "2026-12-29T02:10:05.555"
 },
 {
  "entityId": "cmy6l5np90001m801qtgb1ax8",
  "kind": "extra",
  "name": "Freehand design",
  "description": null,
  "updatedAt": "2026-12-29T02:10:05.555"
 },
 {
  "entityId": "cmy6l76ne0005m8012618kmj8",
  "kind": "extra",
  "name": "Wine or another drink",
  "description": "Wine, tequila, mezcal",
  "updatedAt": "2026-12-29T02:10:05.555"
 },
 {
  "entityId": "cmy6s95zh000jk3017ec166zu",
  "kind": "extra",
  "name": "Headache relief",
  "description": null,
  "updatedAt": "2026-12-29T02:10:05.555"
 }
]$json$) ON CONFLICT DO NOTHING;
  INSERT INTO "Technician" SELECT * FROM json_populate_recordset(NULL::"Technician", $json$[
 {
  "id": "cmy6h7pl60000l9014e6o8tnn",
  "name": "Rebeca",
  "active": true,
  "createdAt": "2026-12-27T23:25:19.818",
  "updatedAt": "2026-12-27T23:25:19.818"
 },
 {
  "id": "cmy6h85ie0007l901nawboirs",
  "name": "Paola",
  "active": true,
  "createdAt": "2026-12-27T23:25:40.454",
  "updatedAt": "2026-12-27T23:31:26.781"
 }
]$json$) ON CONFLICT DO NOTHING;
  INSERT INTO "TechnicianService" SELECT * FROM json_populate_recordset(NULL::"TechnicianService", $json$[
 {
  "technicianId": "cmy6h7pl60000l9014e6o8tnn",
  "serviceId": "cmy6hb7k6000pl901h4aadeg3",
  "durationMinutes": null
 },
 {
  "technicianId": "cmy6h7pl60000l9014e6o8tnn",
  "serviceId": "cmy6hbn0w000rl901a0asfa6v",
  "durationMinutes": null
 },
 {
  "technicianId": "cmy6h7pl60000l9014e6o8tnn",
  "serviceId": "cmy6hbxq0000tl901cjudc3s8",
  "durationMinutes": null
 },
 {
  "technicianId": "cmy6h7pl60000l9014e6o8tnn",
  "serviceId": "cmy6hc7ls000vl901cuxzcdmv",
  "durationMinutes": null
 },
 {
  "technicianId": "cmy6h7pl60000l9014e6o8tnn",
  "serviceId": "cmy6hch30000xl901p3ybjy4z",
  "durationMinutes": null
 },
 {
  "technicianId": "cmy6h7pl60000l9014e6o8tnn",
  "serviceId": "cmy6hcvlt000zl901aply0hk9",
  "durationMinutes": null
 },
 {
  "technicianId": "cmy6h7pl60000l9014e6o8tnn",
  "serviceId": "cmy6hdf4l0013l901lj9ldpsq",
  "durationMinutes": null
 },
 {
  "technicianId": "cmy6h7pl60000l9014e6o8tnn",
  "serviceId": "cmy6hdnzg0015l9015ri5r2jf",
  "durationMinutes": null
 },
 {
  "technicianId": "cmy6h85ie0007l901nawboirs",
  "serviceId": "cmy6hb7k6000pl901h4aadeg3",
  "durationMinutes": null
 },
 {
  "technicianId": "cmy6h85ie0007l901nawboirs",
  "serviceId": "cmy6hbn0w000rl901a0asfa6v",
  "durationMinutes": null
 },
 {
  "technicianId": "cmy6h85ie0007l901nawboirs",
  "serviceId": "cmy6hbxq0000tl901cjudc3s8",
  "durationMinutes": null
 },
 {
  "technicianId": "cmy6h85ie0007l901nawboirs",
  "serviceId": "cmy6hc7ls000vl901cuxzcdmv",
  "durationMinutes": null
 },
 {
  "technicianId": "cmy6h85ie0007l901nawboirs",
  "serviceId": "cmy6hch30000xl901p3ybjy4z",
  "durationMinutes": null
 },
 {
  "technicianId": "cmy6h85ie0007l901nawboirs",
  "serviceId": "cmy6hdf4l0013l901lj9ldpsq",
  "durationMinutes": null
 },
 {
  "technicianId": "cmy6h85ie0007l901nawboirs",
  "serviceId": "cmy6hdnzg0015l9015ri5r2jf",
  "durationMinutes": null
 }
]$json$) ON CONFLICT DO NOTHING;
  INSERT INTO "WorkSchedule" SELECT * FROM json_populate_recordset(NULL::"WorkSchedule", $json$[
 {
  "id": "cmy6h7pl70001l901qx5dkxku",
  "technicianId": "cmy6h7pl60000l9014e6o8tnn",
  "dayOfWeek": 1,
  "startMinutes": 480,
  "endMinutes": 1080
 },
 {
  "id": "cmy6h7pl70002l901hc2cquxk",
  "technicianId": "cmy6h7pl60000l9014e6o8tnn",
  "dayOfWeek": 2,
  "startMinutes": 480,
  "endMinutes": 1080
 },
 {
  "id": "cmy6h7pl70003l90121mtpioq",
  "technicianId": "cmy6h7pl60000l9014e6o8tnn",
  "dayOfWeek": 3,
  "startMinutes": 480,
  "endMinutes": 1080
 },
 {
  "id": "cmy6h7pl70004l901lyw8yhvc",
  "technicianId": "cmy6h7pl60000l9014e6o8tnn",
  "dayOfWeek": 4,
  "startMinutes": 600,
  "endMinutes": 840
 },
 {
  "id": "cmy6h7pl70005l901izgzwdmu",
  "technicianId": "cmy6h7pl60000l9014e6o8tnn",
  "dayOfWeek": 5,
  "startMinutes": 480,
  "endMinutes": 1080
 },
 {
  "id": "cmy6h7pl70006l9019h5qhkqv",
  "technicianId": "cmy6h7pl60000l9014e6o8tnn",
  "dayOfWeek": 6,
  "startMinutes": 480,
  "endMinutes": 840
 },
 {
  "id": "cmy6hfkp90019l901ivkcglfo",
  "technicianId": "cmy6h85ie0007l901nawboirs",
  "dayOfWeek": 1,
  "startMinutes": 480,
  "endMinutes": 1080
 },
 {
  "id": "cmy6hfkp9001al901mp8e16xb",
  "technicianId": "cmy6h85ie0007l901nawboirs",
  "dayOfWeek": 2,
  "startMinutes": 480,
  "endMinutes": 1140
 },
 {
  "id": "cmy6hfkp9001bl901bk0gpztb",
  "technicianId": "cmy6h85ie0007l901nawboirs",
  "dayOfWeek": 3,
  "startMinutes": 480,
  "endMinutes": 1080
 },
 {
  "id": "cmy6hfkpa001cl901ggc1m2n0",
  "technicianId": "cmy6h85ie0007l901nawboirs",
  "dayOfWeek": 4,
  "startMinutes": 480,
  "endMinutes": 1080
 },
 {
  "id": "cmy6hfkpa001dl90152mwvxh1",
  "technicianId": "cmy6h85ie0007l901nawboirs",
  "dayOfWeek": 5,
  "startMinutes": 480,
  "endMinutes": 1080
 },
 {
  "id": "cmy6hfkpa001el901zd76i11r",
  "technicianId": "cmy6h85ie0007l901nawboirs",
  "dayOfWeek": 6,
  "startMinutes": 480,
  "endMinutes": 840
 }
]$json$) ON CONFLICT DO NOTHING;
END
$seed$;

-- 1.22: DRAFT texts of what each service includes, for the details window (the salon still has to
-- confirm them). Added once, only while the description is still a single line; edits are kept.
DO $details$
BEGIN
  UPDATE "Service" SET "description" = "description" || '

- Revisión de tus uñas y tu piel
- Retiro del esmalte anterior
- Limpieza de cutícula en seco, con torno y fresas de precisión
- Corte y limado a la forma que elijas
- Esmaltado ultrafino, pegado a la cutícula
- Aceite de cutícula al terminar

Para quien quiere un acabado muy limpio sin gelish. El esmalte tradicional se retira en casa.' WHERE "id" = 'cmy6hb7k6000pl901h4aadeg3' AND "description" <> '' AND position(chr(10) in "description") = 0;
  UPDATE "MenuTranslation" SET "description" = "description" || '

- A check of your nails and skin
- Removal of your old polish
- Dry cuticle cleaning with an e-file and precision bits
- Cut and file to the shape you choose
- Ultra-thin polish, right up to the cuticle
- Cuticle oil to finish

For a very clean finish without gel. Regular polish comes off at home.' WHERE "entityId" = 'cmy6hb7k6000pl901h4aadeg3' AND "description" <> '' AND position(chr(10) in "description") = 0;
  UPDATE "Service" SET "description" = "description" || '

- Revisión de tus uñas y tu piel
- Limpieza de cutícula en seco, con torno y fresas de precisión
- Corte y limado a la forma que elijas
- Base que empareja la uña
- Gelish en un tono, curado en lámpara
- Aceite de cutícula al terminar

El gelish no se arranca: se retira en el estudio para cuidar tu uña.' WHERE "id" = 'cmy6hbn0w000rl901a0asfa6v' AND "description" <> '' AND position(chr(10) in "description") = 0;
  UPDATE "MenuTranslation" SET "description" = "description" || '

- A check of your nails and skin
- Dry cuticle cleaning with an e-file and precision bits
- Cut and file to the shape you choose
- A base coat that evens out the nail
- Gel polish in one shade, cured under a lamp
- Cuticle oil to finish

Never peel gel polish: we remove it at the studio to protect your nails.' WHERE "entityId" = 'cmy6hbn0w000rl901a0asfa6v' AND "description" <> '' AND position(chr(10) in "description") = 0;
  UPDATE "Service" SET "description" = "description" || '

- Corte y limado a la forma que elijas
- Arreglo básico de cutícula
- Gelish en un solo tono, curado en lámpara
- Sellado con brillo intenso o mate
- Aceite de cutícula al terminar

Sales con el esmalte seco. ¿Traes gel de otro lugar? Agrega «Retiro de gel».' WHERE "id" = 'cmy6hbxq0000tl901cjudc3s8' AND "description" <> '' AND position(chr(10) in "description") = 0;
  UPDATE "MenuTranslation" SET "description" = "description" || '

- Cut and file to the shape you choose
- Basic cuticle care
- Gel polish in one shade, cured under a lamp
- A high-shine or matte top coat
- Cuticle oil to finish

Your polish is dry when you leave. Coming with gel from another place? Add “Gel removal”.' WHERE "entityId" = 'cmy6hbxq0000tl901cjudc3s8' AND "description" <> '' AND position(chr(10) in "description") = 0;
  UPDATE "Service" SET "description" = "description" || '

- Corte y limado a la forma que elijas
- Arreglo básico de cutícula
- Gelish en los tonos que elijas
- Francés, baby boomer o diseño a mano alzada
- Sellado con brillo intenso o mate
- Aceite de cutícula al terminar

Trae tu foto de referencia o mándala por WhatsApp antes de tu cita.' WHERE "id" = 'cmy6hc7ls000vl901cuxzcdmv' AND "description" <> '' AND position(chr(10) in "description") = 0;
  UPDATE "MenuTranslation" SET "description" = "description" || '

- Cut and file to the shape you choose
- Basic cuticle care
- Gel polish in the shades you choose
- French tips, baby boomer or freehand design
- A high-shine or matte top coat
- Cuticle oil to finish

Bring your reference photo, or send it on WhatsApp before your visit.' WHERE "entityId" = 'cmy6hc7ls000vl901cuxzcdmv' AND "description" <> '' AND position(chr(10) in "description") = 0;
  UPDATE "Service" SET "description" = "description" || '

- Baño tibio para tus pies
- Corte, limado y arreglo de cutícula
- Limado de durezas
- Exfoliación y mascarilla
- Masaje relajante
- Esmaltado en el tono que elijas

Trae sandalias si puedes: el esmalte tradicional necesita tiempo para secar.' WHERE "id" = 'cmy6hdf4l0013l901lj9ldpsq' AND "description" <> '' AND position(chr(10) in "description") = 0;
  UPDATE "MenuTranslation" SET "description" = "description" || '

- A warm foot bath
- Cut, file and cuticle care
- Smoothing of rough skin
- Exfoliation and mask
- A relaxing massage
- Polish in the shade you choose

Bring sandals if you can: regular polish needs time to dry.' WHERE "entityId" = 'cmy6hdf4l0013l901lj9ldpsq' AND "description" <> '' AND position(chr(10) in "description") = 0;
  UPDATE "Service" SET "description" = "description" || '

- Corte y limado
- Arreglo de cutícula
- Limado de durezas
- Gelish en un solo tono, curado en lámpara
- Aceite de cutícula al terminar

El gelish sale seco: puedes ponerte tus zapatos al terminar.' WHERE "id" = 'cmy6hdnzg0015l9015ri5r2jf' AND "description" <> '' AND position(chr(10) in "description") = 0;
  UPDATE "MenuTranslation" SET "description" = "description" || '

- Cut and file
- Cuticle care
- Smoothing of rough skin
- Gel polish in one shade, cured under a lamp
- Cuticle oil to finish

Gel polish is dry when you leave, so you can put your shoes on right away.' WHERE "entityId" = 'cmy6hdnzg0015l9015ri5r2jf' AND "description" <> '' AND position(chr(10) in "description") = 0;
  UPDATE "Service" SET "description" = "description" || '

- Corte y limado a la forma que elijas
- Arreglo de cutícula
- Exfoliación de manos
- Baño de parafina tibia
- Masaje de manos
- Esmaltado en el tono que elijas

Ideal si sientes las manos resecas.' WHERE "id" = 'cmy6hch30000xl901p3ybjy4z' AND "description" <> '' AND position(chr(10) in "description") = 0;
  UPDATE "MenuTranslation" SET "description" = "description" || '

- Cut and file to the shape you choose
- Cuticle care
- Hand exfoliation
- A warm paraffin bath
- A hand massage
- Polish in the shade you choose

Ideal if your hands feel dry.' WHERE "entityId" = 'cmy6hch30000xl901p3ybjy4z' AND "description" <> '' AND position(chr(10) in "description") = 0;
  UPDATE "Service" SET "description" = "description" || '

- Preparación de la uña natural
- Extensión con acrílico al largo que elijas
- Forma: almendra, cuadrada, coffin o la que prefieras
- Limado y pulido
- Color en un tono
- Aceite de cutícula al terminar

El acrílico necesita retoque conforme crece tu uña; te decimos cuándo volver.' WHERE "id" = 'cmy6hcvlt000zl901aply0hk9' AND "description" <> '' AND position(chr(10) in "description") = 0;
  UPDATE "MenuTranslation" SET "description" = "description" || '

- Preparation of your natural nails
- Acrylic extension to the length you choose
- Shape: almond, square, coffin or the one you prefer
- Filing and buffing
- Color in one shade
- Cuticle oil to finish

Acrylic needs a fill as your nails grow; we tell you when to come back.' WHERE "entityId" = 'cmy6hcvlt000zl901aply0hk9' AND "description" <> '' AND position(chr(10) in "description") = 0;
  UPDATE "ServiceExtra" SET "name" = 'Copa de vino, tequila o mezcal', "description" = 'Para acompañar tu cita. Solo mayores de 18 años.' WHERE "id" = 'cmy6l76ne0005m8012618kmj8' AND "name" = 'Vino o Otro Alcohol';
  UPDATE "ServiceExtra" SET "name" = 'Masaje de cabeza', "description" = 'Un masaje relajante durante tu cita.' WHERE "id" = 'cmy6s95zh000jk3017ec166zu' AND "name" = 'Headache relief';
  UPDATE "MenuTranslation" SET "name" = 'Glass of wine, tequila or mezcal', "description" = 'To enjoy during your visit. Over 18s only.' WHERE "entityId" = 'cmy6l76ne0005m8012618kmj8' AND "name" = 'Wine or another drink';
  UPDATE "MenuTranslation" SET "name" = 'Head massage', "description" = 'A relaxing massage during your visit.' WHERE "entityId" = 'cmy6s95zh000jk3017ec166zu' AND "name" = 'Headache relief';
  UPDATE "SalonSettings" SET "name" = 'Black Rococó' WHERE "name" = 'Black Rococco';
END
$details$;

-- 1.25: two sample offers so the first screen can be seen with them. Only while nobody has saved
-- the offers from Admin › Página de inicio (after that the salon's own list stays, even if empty).
UPDATE "SalonSettings"
SET "homeContent" = COALESCE("homeContent", '{}'::jsonb) || '{"offers":[
  {"id":"samplenewyear","kind":"newyear","active":true,"value":{"es":"15 %","en":"15% off"},"title":{"es":"Año Nuevo, uñas nuevas","en":"New year, new nails"},"detail":{"es":"En cualquier gelish","en":"On any gel manicure"},"from":"2026-12-26","until":"2027-01-15","target":"booking"},
  {"id":"samplefirst","kind":"first","active":true,"value":{"es":"10 %","en":"10%"},"title":{"es":"en tu primera cita","en":"off your first visit"},"detail":{"es":"Para clientas nuevas","en":"For new clients"},"from":"","until":"","target":"booking"},
  {"id":"samplexmas","kind":"christmas","active":true,"value":{"es":"Gratis","en":"Free"},"title":{"es":"diseño navideño","en":"Christmas nail art"},"detail":{"es":"Con tu manicura rusa","en":"With your Russian manicure"},"from":"2026-12-01","until":"2026-12-25","target":"booking"}
]}'::jsonb
WHERE "id" = 'primary' AND NOT (COALESCE("homeContent", '{}'::jsonb) ? 'offers');

-- 1.26: the sample offers now take off a real amount (only the untouched samples of 1.25).
UPDATE "SalonSettings"
SET "homeContent" = jsonb_set(jsonb_set("homeContent", '{offers,0,discount}', jsonb_build_object(
      'mode', 'PERCENT', 'percent', 15, 'amountCents', 0, 'bundles', false, 'newClients', false,
      'serviceIds', COALESCE((SELECT jsonb_agg("id") FROM "Service" WHERE "name" ILIKE '%gelish%' AND "active" AND "archivedAt" IS NULL), '[]'::jsonb))),
    '{offers,1,discount}', '{"mode":"PERCENT","percent":10,"amountCents":0,"bundles":false,"newClients":true,"serviceIds":[]}'::jsonb)
WHERE "id" = 'primary'
  AND "homeContent"#>>'{offers,0,id}' = 'samplenewyear' AND NOT ("homeContent"#>'{offers,0}' ? 'discount')
  AND "homeContent"#>>'{offers,1,id}' = 'samplefirst' AND NOT ("homeContent"#>'{offers,1}' ? 'discount');
