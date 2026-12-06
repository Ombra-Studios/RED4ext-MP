// The server and client bundles share this formatter. The Windows target uses LLP64.
const formatLogMessage = (() => {
  const directive = /%%|%([-+ #0]*)([1-9]\d*|\*)?(?:\.(\d*|\*))?(hh|ll|I32|I64|[hlLwjztI])?([diuoxXfFeEgGscSC])/g;
  const integerBits = {hh: 8, h: 16, '': 32, l: 32, I32: 32, ll: 64, I64: 64, j: 64, z: 64, t: 64, I: 64};

  function dimension(value, maximum) {
    if (!Number.isSafeInteger(value) || Math.abs(value) > maximum) {
      throw RangeError('Logger field outside supported range');
    }
    return value;
  }

  function integerValue(value) {
    if (typeof value === 'bigint') return value;
    if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value);
    if (typeof value === 'string' && /^[+-]?\d{1,20}$/.test(value)) return BigInt(value);
    throw TypeError('Logger expects an exact integer (Number, BigInt or decimal string)');
  }

  function sign(negative, flags) {
    if (negative) return '-';
    if (flags.includes('+')) return '+';
    return flags.includes(' ') ? ' ' : '';
  }

  function formatInteger(value, type, length, flags, precision) {
    const signed = type === 'd' || type === 'i';
    const bits = integerBits[length];
    const raw = integerValue(value);
    const number = signed ? BigInt.asIntN(bits, raw) : BigInt.asUintN(bits, raw);
    const radix = {o: 8, x: 16, X: 16}[type] || 10;
    const magnitude = number < 0n ? -number : number;
    let digits = magnitude === 0n && precision === 0 ? '' : magnitude.toString(radix);
    if (precision !== undefined) digits = digits.padStart(precision, '0');
    if (type === 'X') digits = digits.toUpperCase();
    let prefix = signed ? sign(number < 0n, flags) : '';
    if (flags.includes('#')) {
      if (radix === 8 && !digits.startsWith('0')) prefix = '0';
      if (radix === 16 && magnitude !== 0n) prefix = '0' + type;
    }
    return {prefix, digits, zeroPad: precision === undefined};
  }

  // Convert a finite, nonnegative binary64 into an exact decimal coefficient and scale.
  // This retains both halfway cases and the integer digits above 1e21.
  const bits = new DataView(new ArrayBuffer(8));
  function decimalParts(value) {
    if (value === 0) return {coefficient: 0n, scale: 0};
    bits.setFloat64(0, value);
    const high = bits.getUint32(0);
    const exponent = high >>> 20;
    const hiddenBit = exponent === 0 ? 0 : 0x100000;
    const mantissa = (BigInt((high & 0xfffff) + hiddenBit) << 32n) | BigInt(bits.getUint32(4));
    const power = Math.max(1, exponent) - 1023 - 52;
    if (power >= 0) return {coefficient: mantissa << BigInt(power), scale: 0};
    return {coefficient: mantissa * 5n ** BigInt(-power), scale: -power};
  }

  function roundDecimal(coefficient, discard) {
    if (discard <= 0) return coefficient * 10n ** BigInt(-discard);
    const divisor = 10n ** BigInt(discard);
    const quotient = coefficient / divisor;
    const twiceRemainder = (coefficient % divisor) * 2n;
    const roundUp = twiceRemainder > divisor || (twiceRemainder === divisor && quotient % 2n === 1n);
    return roundUp ? quotient + 1n : quotient;
  }

  function fixedDigits(digits, fraction, point) {
    if (fraction <= 0) return digits + '0'.repeat(-fraction) + (point ? '.' : '');
    const padded = digits.padStart(fraction + 1, '0');
    return padded.slice(0, -fraction) + '.' + padded.slice(-fraction);
  }

  function decimalFloat(value, type, precision, alternate) {
    const {coefficient, scale} = decimalParts(value);
    if (type === 'f') {
      return fixedDigits(roundDecimal(coefficient, scale - precision).toString(), precision, alternate);
    }
    const significant = type === 'e' ? precision + 1 : Math.max(1, precision);
    let exponent = coefficient === 0n ? 0 : coefficient.toString().length - scale - 1;
    let digits = roundDecimal(coefficient, scale + exponent + 1 - significant).toString();
    if (digits.length > significant) {
      exponent++;
      digits = digits.slice(0, significant);
    }
    digits = digits.padEnd(significant, '0');
    const scientific = type === 'e' || exponent < -4 || exponent >= significant;
    const fraction = significant - 1 - (scientific ? 0 : exponent);
    let result = fixedDigits(digits, fraction, alternate);
    if (type === 'g' && !alternate && result.includes('.')) result = result.replace(/0+$/, '').replace(/\.$/, '');
    if (scientific) result += 'e' + (exponent < 0 ? '-' : '+') + String(Math.abs(exponent)).padStart(2, '0');
    return result;
  }

  function formatFloat(value, type, flags, precision) {
    if (typeof value !== 'number') throw TypeError('Logger expects a floating-point Number');
    const prefix = sign(value < 0 || Object.is(value, -0), flags);
    const lower = type.toLowerCase();
    let digits;
    if (Number.isFinite(value)) digits = decimalFloat(Math.abs(value), lower, precision ?? 6, flags.includes('#'));
    else digits = Number.isNaN(value) ? 'nan' : 'inf';
    return {prefix, digits: type === lower ? digits : digits.toUpperCase(), zeroPad: Number.isFinite(value)};
  }

  function formatText(value, type, precision) {
    let digits;
    if (type.toLowerCase() === 's') {
      digits = String(value);
      if (precision !== undefined) digits = digits.slice(0, precision);
    } else if (typeof value === 'string') {
      digits = value ? String.fromCodePoint(value.codePointAt(0)) : '';
    } else {
      digits = String.fromCodePoint(value);
    }
    return {prefix: '', digits, zeroPad: false};
  }

  return function formatLogMessage(format, args) {
    let index = 0;
    return String(format).replace(directive, (token, flags, width, precision, length = '', type) => {
      if (token === '%%') return '%';
      const integer = 'diuoxX'.includes(type);
      const floating = 'fFeEgG'.includes(type);
      if (integer && !Object.prototype.hasOwnProperty.call(integerBits, length)) return token;
      if (floating && !['', 'l', 'L'].includes(length)) return token;
      if (!integer && !floating && !['', 'h', 'l', 'w'].includes(length)) return token;
      const fields = Number(width === '*') + Number(precision === '*');
      if (index + fields >= args.length) {
        index = args.length;
        return token;
      }

      const fieldWidth = dimension(width === '*' ? args[index++] : Number(width || 0), 4096);
      if (precision === '*') {
        precision = args[index++];
        if (!Number.isSafeInteger(precision)) throw TypeError('Logger expects an integer precision');
        if (precision < 0) precision = undefined;
      }
      if (precision !== undefined) precision = dimension(Number(precision), floating ? 100 : 4096);
      const value = args[index++];
      let part;
      if (integer) part = formatInteger(value, type, length, flags, precision);
      else if (floating) part = formatFloat(value, type, flags, precision);
      else part = formatText(value, type, precision);

      const text = part.prefix + part.digits;
      if (fieldWidth < 0 || flags.includes('-')) return text.padEnd(Math.abs(fieldWidth), ' ');
      if (part.zeroPad && flags.includes('0')) return part.prefix + part.digits.padStart(fieldWidth - part.prefix.length, '0');
      return text.padStart(fieldWidth, ' ');
    });
  };
})();
