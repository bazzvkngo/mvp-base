// Reglas Firestore para SECRETARIA (etapa 2): solo lectura de clientes y de Taller (sin servicios).
// La lista de colecciones sale de firestore.rules: una colección nueva queda cubierta y, si no está
// en las listas de abajo, el test exige que SECRETARIA no pueda leerla ni escribirla.
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {deleteApp, initializeApp} from "firebase/app";
import {connectAuthEmulator, getAuth, signInAnonymously} from "firebase/auth";
import {
  collection,
  connectFirestoreEmulator,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  query,
  setDoc,
  updateDoc,
  where,
} from "firebase/firestore";

const PROJECT_ID = process.env.GCLOUD_PROJECT || "tesis-inventario-ia";
const requireFromFunctions = createRequire(new URL("../functions/package.json", import.meta.url));
const {deleteApp: deleteAdminApp, initializeApp: initializeAdminApp} = requireFromFunctions("firebase-admin/app");
const {getFirestore: getAdminFirestore} = requireFromFunctions("firebase-admin/firestore");

// Subcolecciones de negocios/{id} que SECRETARIA puede LEER (nunca escribir). Patrón con * por cada comodín.
const SECRETARIA_READABLE = new Set([
  "clientes",
  "vehiculos",
  "plazasTaller",
  "ordenesTrabajo",
  "ordenesTrabajo/*/diagnosticos",
]);
// Taller: sin módulo habilitado en el negocio, estas se cierran aunque el rol sea el correcto.
const TALLER_MODULE_GATED = new Set(["vehiculos", "plazasTaller", "ordenesTrabajo", "ordenesTrabajo/*/diagnosticos"]);
// Hoy legibles por cualquier miembro activo (regla `canAccessBusiness`, sin filtro de rol): impuestos y
// ajuste de stock negativo. Está fijado a propósito; si se cierra, este test debe actualizarse.
const READABLE_BY_ANY_MEMBER = new Set(["configuracion"]);
// Colecciones que el test exige haber controlado con OWNER (probando que el rechazo a SECRETARIA es por rol y no
// por un dato de prueba mal armado).
const MUST_BE_OWNER_CONTROLLED = [
  "ventas", "movimientosInventario", "inventario", "adquisicionesInventario", "compras", "recepciones",
  "ordenesCompra", "financialMovements", "trabajos", "proveedores", "cotizaciones", "referencias",
  "config", "empresa", "notificaciones", "ordenesTrabajo/*/servicios",
];
// Colecciones de primer nivel con lectura legítima para cualquier sesión (catálogos) o para el propio usuario.
const TOP_LEVEL_OPEN = new Set(["negocios", "usuarios", "membresias", "paises", "regiones", "comunas", "monedas", "rubros", "metadatos"]);

function parseRulesCollections() {
  const source = readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");
  const stack = [];
  const found = [];
  let depth = 0;
  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.replace(/\/\/.*$/, "");
    const net = (line.match(/\{/g) || []).length - (line.match(/\}/g) || []).length;
    const match = line.match(/^\s*match\s+(\/\S+)\s*\{/);
    if (match) {
      stack.push({segment: match[1], openDepth: depth});
      depth += net;
      // Una ruta con ubicación de documento y colección: lo anterior a `documents` no cuenta.
      found.push(stack.slice(1).map((item) => item.segment.replace(/^\//, "")));
      continue;
    }
    depth += net;
    while (stack.length && depth <= stack[stack.length - 1].openDepth) stack.pop();
  }
  return found.filter((chain) => chain.length && !chain.some((segment) => segment.includes("=**")));
}

// Nombre de la colección con * por cada id intermedio: clientes/{id} -> clientes; ordenesTrabajo/{id}/diagnosticos/{id}
// -> ordenesTrabajo/*/diagnosticos.
const toWildcardPattern = (segments) => segments.join("/").replace(/\/\{[^}]+\}/g, "/*").replace(/\/\*$/, "");
const toConcretePath = (segments) => segments.map((segment) => segment.replace(/\{[^}]+\}/g, "probe")).join("/");

function createClient(name) {
  const app = initializeApp({apiKey: "demo-key", appId: `demo-${name}`, projectId: PROJECT_ID}, name);
  const auth = getAuth(app);
  const db = getFirestore(app);
  connectAuthEmulator(auth, "http://127.0.0.1:9099", {disableWarnings: true});
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
  return {app, auth, db};
}

async function expectDenied(label, operation) {
  try {
    await operation();
  } catch (error) {
    if (String(error?.code || "").includes("permission-denied")) return;
    throw new Error(`${label}: error distinto de permission-denied (${error?.code || error?.message})`);
  }
  throw new Error(`Se esperaba denegación: ${label}`);
}

async function main() {
  const secretariaClient = createClient("secretaria-rules");
  const ownerClient = createClient("secretaria-rules-owner");
  const adminApp = initializeAdminApp({projectId: PROJECT_ID}, "secretaria-rules-admin");
  const adminDb = getAdminFirestore(adminApp);

  try {
    const secretariaUid = (await signInAnonymously(secretariaClient.auth)).user.uid;
    const ownerUid = (await signInAnonymously(ownerClient.auth)).user.uid;
    const businessId = `sec-rules-a-${ownerUid}`;
    const foreignBusinessId = `sec-rules-b-${ownerUid}`;

    const businessData = {
      estado: "activo",
      verificacionEmpresa: {estado: "VERIFICADA"},
      modulosHabilitados: ["taller", "veterinaria"],
      creadoPorUid: ownerUid,
    };
    await Promise.all([
      adminDb.doc(`negocios/${businessId}`).set(businessData),
      adminDb.doc(`negocios/${foreignBusinessId}`).set(businessData),
      adminDb.doc(`usuarios/${ownerUid}`).set({negocioActivoId: businessId, estadoPlataforma: "activo"}),
      adminDb.doc(`usuarios/${secretariaUid}`).set({negocioActivoId: businessId, estadoPlataforma: "activo"}),
      adminDb.doc(`membresias/${businessId}__${ownerUid}`).set({negocioId: businessId, uid: ownerUid, rol: "OWNER", estado: "activo"}),
      adminDb.doc(`membresias/${businessId}__${secretariaUid}`).set({negocioId: businessId, uid: secretariaUid, rol: "SECRETARIA", estado: "activo"}),
      // SECRETARIA no es miembro del otro negocio.
      adminDb.doc(`membresias/${foreignBusinessId}__${ownerUid}`).set({negocioId: foreignBusinessId, uid: ownerUid, rol: "OWNER", estado: "activo"}),
    ]);

    const chains = parseRulesCollections();
    const businessChains = chains.filter((chain) => chain[0].startsWith("negocios/") && chain.length > 1)
      .map((chain) => chain.slice(1));
    const topLevelChains = chains.filter((chain) => chain.length === 1 && !chain[0].startsWith("negocios/"));
    const nestedUserChains = chains.filter((chain) => chain[0].startsWith("usuarios/") && chain.length > 1)
      .map((chain) => chain.slice(1));
    assert(businessChains.length >= 40, `Se esperaban muchas colecciones bajo negocios/{id}; se parsearon ${businessChains.length}`);

    const patterns = businessChains.map(toWildcardPattern);
    for (const expected of [...SECRETARIA_READABLE, ...READABLE_BY_ANY_MEMBER, ...MUST_BE_OWNER_CONTROLLED]) {
      assert(patterns.includes(expected), `La lista del test menciona «${expected}», que ya no existe en firestore.rules`);
    }
    console.log(`Colecciones bajo negocios/{id} halladas en firestore.rules: ${businessChains.length}`);

    // Datos de prueba: un documento por colección (y sus ancestros), con los campos que las reglas validan.
    const seedFor = (id) => ({
      negocioId: id, businessId: id, otId: "probe", trabajoId: "probe", tareaId: "probe", uid: ownerUid,
      responsableUid: ownerUid, profesionalUid: ownerUid, estado: "activo", leida: false,
    });
    // Cada segmento de una regla incluye el id de su documento (clientes/{clienteId}), así que la ruta
    // concreta es siempre de documento. Se siembran también los documentos ancestros.
    const docPathOf = (id, segments) => `negocios/${id}/${toConcretePath(segments)}`;
    const parentCollectionOf = (path) => path.slice(0, path.lastIndexOf("/"));
    const seeds = new Set();
    for (const id of [businessId, foreignBusinessId]) {
      for (const segments of businessChains) {
        const parts = docPathOf(id, segments).split("/");
        for (let length = 4; length <= parts.length; length += 2) seeds.add(parts.slice(0, length).join("/"));
      }
    }
    await Promise.all([...seeds].map((path) => adminDb.doc(path).set(seedFor(path.split("/")[1]), {merge: true})));

    const stats = {readable: 0, deniedRead: 0, ownerControlled: 0, writes: 0};
    const ownerControlled = new Set();

    for (const segments of businessChains) {
      const pattern = toWildcardPattern(segments);
      const ownDoc = docPathOf(businessId, segments);
      const foreignDoc = docPathOf(foreignBusinessId, segments);
      const ownCollection = parentCollectionOf(ownDoc);
      const readable = SECRETARIA_READABLE.has(pattern) || READABLE_BY_ANY_MEMBER.has(pattern);

      if (readable) {
        const snapshot = await getDoc(doc(secretariaClient.db, ownDoc));
        assert(snapshot.exists(), `SECRETARIA debería poder leer ${pattern}`);
        if (ownCollection) {
          const constraints = [where("negocioId", "==", businessId)];
          if (pattern.endsWith("/diagnosticos")) constraints.push(where("otId", "==", "probe"));
          if (SECRETARIA_READABLE.has(pattern)) {
            const listing = await getDocs(query(collection(secretariaClient.db, ownCollection), ...constraints));
            assert(listing.size >= 1, `SECRETARIA no pudo listar ${pattern}`);
          }
        }
        // Solo el negocio propio: el mismo documento del otro negocio queda cerrado.
        await expectDenied(`SECRETARIA lee ${pattern} de otro negocio`, () => getDoc(doc(secretariaClient.db, foreignDoc)));
        stats.readable += 1;
      } else {
        await expectDenied(`SECRETARIA lee ${pattern}`, () => getDoc(doc(secretariaClient.db, ownDoc)));
        if (ownCollection) {
          await expectDenied(`SECRETARIA lista ${pattern}`, () => getDocs(collection(secretariaClient.db, ownCollection)));
        }
        stats.deniedRead += 1;
        // Control: el OWNER sí lee el mismo documento, así que el rechazo es por rol.
        try {
          await getDoc(doc(ownerClient.db, ownDoc)).then((snapshot) => {
            if (snapshot.exists()) ownerControlled.add(pattern);
          });
        } catch {
          // Cerrada para todos (solo backend): también cuenta como denegada.
        }
      }

      // Escritura: SECRETARIA no escribe en ninguna colección, ni siquiera en las que lee.
      const newDoc = ownDoc.replace(/\/[^/]+$/, "/sec-new-doc");
      await expectDenied(`SECRETARIA crea en ${pattern}`, () => setDoc(doc(secretariaClient.db, newDoc), seedFor(businessId)));
      await expectDenied(`SECRETARIA actualiza en ${pattern}`, () => updateDoc(doc(secretariaClient.db, ownDoc), {tocadoPorSecretaria: true}));
      await expectDenied(`SECRETARIA elimina en ${pattern}`, () => deleteDoc(doc(secretariaClient.db, ownDoc)));
      stats.writes += 3;
    }
    stats.ownerControlled = ownerControlled.size;
    for (const pattern of MUST_BE_OWNER_CONTROLLED) {
      assert(ownerControlled.has(pattern), `Sin control de rol para ${pattern}: el OWNER tampoco la leyó con el dato de prueba`);
    }

    // Servicios de la OT: pendiente de decisión (guardan precios congelados); cerrada para SECRETARIA.
    await expectDenied("SECRETARIA lee servicios de la OT",
      () => getDoc(doc(secretariaClient.db, `negocios/${businessId}/ordenesTrabajo/probe/servicios/probe`)));

    // Taller: el módulo apagado cierra la lectura aunque el rol sea el correcto; clientes no depende del módulo.
    await adminDb.doc(`negocios/${businessId}`).update({modulosHabilitados: []});
    for (const segments of businessChains) {
      const pattern = toWildcardPattern(segments);
      if (!TALLER_MODULE_GATED.has(pattern)) continue;
      await expectDenied(`Taller apagado: SECRETARIA lee ${pattern}`, () => getDoc(doc(secretariaClient.db, docPathOf(businessId, segments))));
    }
    assert((await getDoc(doc(secretariaClient.db, `negocios/${businessId}/clientes/probe`))).exists(), "clientes no depende del módulo Taller");
    await adminDb.doc(`negocios/${businessId}`).update({modulosHabilitados: ["taller", "veterinaria"]});
    console.log("OK Taller apagado cierra la lectura; clientes sigue abierta");

    // Una membresía suspendida pierde la lectura.
    await adminDb.doc(`membresias/${businessId}__${secretariaUid}`).update({estado: "suspendido"});
    await expectDenied("SECRETARIA suspendida lee clientes", () => getDoc(doc(secretariaClient.db, `negocios/${businessId}/clientes/probe`)));
    await adminDb.doc(`membresias/${businessId}__${secretariaUid}`).update({estado: "activo"});

    // Colecciones de primer nivel y datos de otros usuarios.
    for (const chain of topLevelChains) {
      const name = chain[0].replace(/\/\{[^}]+\}$/, "");
      if (TOP_LEVEL_OPEN.has(name)) continue;
      const path = `${name}/probe`;
      await adminDb.doc(path).set({uid: ownerUid, negocioId: businessId});
      await expectDenied(`SECRETARIA lee ${name}`, () => getDoc(doc(secretariaClient.db, path)));
      await expectDenied(`SECRETARIA escribe ${name}`, () => setDoc(doc(secretariaClient.db, `${name}/sec-new-doc`), {uid: secretariaUid}));
    }
    await expectDenied("SECRETARIA lee el perfil de otro usuario", () => getDoc(doc(secretariaClient.db, `usuarios/${ownerUid}`)));
    await expectDenied("SECRETARIA lee membresía de otro usuario", () => getDoc(doc(secretariaClient.db, `membresias/${businessId}__${ownerUid}`)));
    for (const segments of nestedUserChains) {
      const path = `usuarios/${ownerUid}/${toConcretePath(segments)}`;
      await adminDb.doc(path).set({uidUsuario: ownerUid, estado: "activo"});
      await expectDenied(`SECRETARIA lee ${path}`, () => getDoc(doc(secretariaClient.db, path)));
      await expectDenied(`SECRETARIA escribe ${path}`, () => setDoc(doc(secretariaClient.db, path), {uidUsuario: secretariaUid}));
    }

    console.log(`OK SECRETARIA lee ${stats.readable} colecciones permitidas (${[...SECRETARIA_READABLE].join(", ")}) + ${[...READABLE_BY_ANY_MEMBER].join(", ")} (abierta a todo miembro)`);
    console.log(`OK SECRETARIA denegada en lectura en ${stats.deniedRead} colecciones (${stats.ownerControlled} controladas con OWNER, el resto cerradas a todo cliente)`);
    console.log(`OK SECRETARIA denegada en ${stats.writes} intentos de escritura (crear/actualizar/eliminar en cada colección)`);
    console.log("SECRETARIA_RULES_SMOKE_OK");
  } finally {
    await Promise.all([
      deleteApp(secretariaClient.app),
      deleteApp(ownerClient.app),
      deleteAdminApp(adminApp),
    ]);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

main().catch((error) => {
  console.error("SECRETARIA_RULES_SMOKE_FAILED", error?.code || "", error?.message || error);
  process.exitCode = 1;
});
