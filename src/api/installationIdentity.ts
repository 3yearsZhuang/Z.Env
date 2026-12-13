/**
 * 清单身份由十个长度前缀字段构成。长度是 UTF-8 字节数，路径内允许冒号、
 * 分号和非 ASCII 字符。只校验已有身份，不在前端构造或截短它。
 */
export function inventoryIdentity(value: unknown) {
  const prefix = "installation:v1:";
  if (
    typeof value !== "string" ||
    value.length > 16384 ||
    !value.startsWith(prefix) ||
    /[\p{Cc}\uD800-\uDFFF]/u.test(value)
  )
    return null;
  const encoder = new TextEncoder();
  const [zero, nine, colon, separator, absent] = encoder.encode("09:;-");
  const bytes = encoder.encode(value);
  if (bytes.length > 16384) return null;
  const decode = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const fields: (string | null)[] = [];
  let offset = prefix.length;
  for (let i = 0; i < 10; i++) {
    if (i >= 6 && bytes[offset] === absent && bytes[offset + 1] === separator) {
      fields.push(null);
      offset += 2;
      continue;
    }
    if (bytes[offset] <= zero || bytes[offset] > nine) return null;
    let length = 0;
    while (bytes[offset] >= zero && bytes[offset] <= nine) {
      length = length * 10 + bytes[offset++] - zero;
      if (length > 4096) return null;
    }
    if (bytes[offset++] !== colon || bytes[offset + length] !== separator) return null;
    fields.push(decode.decode(bytes.subarray(offset, offset + length)));
    offset += length + 1;
  }
  if (offset !== bytes.length) return null;
  const [
    tool,
    provider,
    packageId,
    kind,
    platform,
    locator,
    executable,
    canonical,
    version,
    architecture,
  ] = fields;
  return {
    tool,
    provider,
    packageId,
    kind,
    platform,
    locator,
    executable,
    canonical,
    version,
    architecture,
  };
}
