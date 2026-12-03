import {buildFiscalIdentifier, isValidFiscalIdentifier} from "../../domain/fiscalIdentifier.mjs";

export function normalizeVeterinarySearchText(value) {
  return String(value ?? "").trim().toLocaleLowerCase("es")
      .normalize("NFD").replace(/\p{Diacritic}/gu, "");
}

export function getVeterinaryFiscalSearchKey(countryCode, value) {
  const text = String(value ?? "").trim();
  if (!/^[A-Z0-9. /-]{1,64}$/i.test(text) || !/\d/.test(text)) return "";
  const {paisCodigo, identificadorFiscalNormalizado: key} = buildFiscalIdentifier(countryCode, text);
  const complete = paisCodigo === "CL" ? /^[\dK. -]+$/i.test(text) && /^\d{7,8}[\dK]$/.test(key)
    : isValidFiscalIdentifier(paisCodigo, key);
  return complete ? key : "";
}
