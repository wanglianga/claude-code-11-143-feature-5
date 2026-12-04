/**
 * 精确有理数：基于 bigint 的分数。
 * 全程不使用浮点，相等判断是精确相等，不做容差比较。
 */
export class Fraction {
  readonly num: bigint;
  readonly den: bigint; // 恒为正

  private constructor(num: bigint, den: bigint) {
    this.num = num;
    this.den = den;
  }

  static ZERO = new Fraction(0n, 1n);
  static ONE = new Fraction(1n, 1n);

  static of(num: bigint | number | string, den: bigint | number | string = 1n): Fraction {
    const n = BigInt(num);
    const d = BigInt(den);
    if (d === 0n) throw new Error('有理数分母为 0');
    return new Fraction(n, d).normalize();
  }

  /** 解析 "p/q"、整数、带分数形式的字符串；空串按 0 处理（由调用方决定是否允许）。 */
  static parse(text: string): Fraction {
    const s = text.trim();
    if (s === '') throw new Error('空的有理数');
    if (!/^[+-]?\d+(\/\d+)?$/.test(s)) {
      throw new Error(`无法解析有理数: ${text}`);
    }
    const slash = s.indexOf('/');
    if (slash < 0) return Fraction.of(BigInt(s));
    return Fraction.of(BigInt(s.slice(0, slash)), BigInt(s.slice(slash + 1)));
  }

  private normalize(): Fraction {
    if (this.num === 0n) return Fraction.ZERO;
    let n = this.num;
    let d = this.den;
    if (d < 0n) {
      n = -n;
      d = -d;
    }
    const g = gcdAbs(n, d);
    return new Fraction(n / g, d / g);
  }

  isZero(): boolean {
    return this.num === 0n;
  }

  isNegative(): boolean {
    return this.num < 0n;
  }

  add(o: Fraction): Fraction {
    return new Fraction(this.num * o.den + o.num * this.den, this.den * o.den).normalize();
  }

  sub(o: Fraction): Fraction {
    return new Fraction(this.num * o.den - o.num * this.den, this.den * o.den).normalize();
  }

  mul(o: Fraction): Fraction {
    return new Fraction(this.num * o.num, this.den * o.den).normalize();
  }

  div(o: Fraction): Fraction {
    if (o.num === 0n) throw new Error('有理数除以零');
    return new Fraction(this.num * o.den, this.den * o.num).normalize();
  }

  neg(): Fraction {
    return new Fraction(-this.num, this.den);
  }

  abs(): Fraction {
    return this.isNegative() ? this.neg() : this;
  }

  inv(): Fraction {
    if (this.num === 0n) throw new Error('零没有倒数');
    const n = this.den;
    const d = this.num;
    return new Fraction(d < 0n ? -n : n, d < 0n ? -d : d);
  }

  eq(o: Fraction): boolean {
    return this.num === o.num && this.den === o.den;
  }

  /** 仅用于显示："-3/4"、"2"。 */
  toString(): string {
    if (this.den === 1n) return this.num.toString();
    return `${this.num}/${this.den}`;
  }

  /** 对 1 取余，结果落在 [0,1)，仅在显示屏幕角度时使用。 */
  modOne(): Fraction {
    if (this.num === 0n) return Fraction.ZERO;
    const r = modPositive(this.num, this.den);
    return r === 0n ? Fraction.ZERO : new Fraction(r, this.den).normalize();
  }

  /** 对 1 取余并转为角度（度），仅用于 SVG 旋转。 */
  modOneDegrees(): number {
    const r = this.modOne();
    // 显示层允许浮点：SVG transform 不参与任何约束判断
    return Number(r.num) / Number(r.den) * 360;
  }
}

function gcdAbs(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

/** 正分母下的非负余数。 */
function modPositive(num: bigint, den: bigint): bigint {
  const r = num % den;
  return r < 0n ? r + den : r;
}
