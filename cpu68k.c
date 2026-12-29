/*
 * cpu68k.c — WebAssembly版 68000 CPUコア (ToDo 630)
 *
 * cpu68k.js（JS版コア）の忠実な移植。JS版は残し、両版で
 * 出入り口（レジスタ/メモリ/トラップ呼び返し/fault）をそろえて
 * 切り替え可能にする。命令の意味論・フラグの癖・fault文面の
 * 材料はJS版と一致させること（同等性テスト
 * test/todo630-wasm-cpu-test.js が突き合わせる）。JS版に修正が
 * 入ったら、こちらにも同じ修正を入れること。
 *
 * 配置: ゲストメモリ16MiBはリニアメモリの0x100000から。
 * JS側は同じ領域へUint8Arrayビューを張って共有する
 * （メモリは固定サイズで確保し、growしないのでビューは
 * detachしない）。状態（レジスタ等）はState構造体に置き、
 * JS側はInt32Arrayビュー＋getter/setterで同じ形に見せる。
 * トラップ（A-line）・pcHook・suspendPoll・onFault・ioReadは
 * importでJSへ呼び返す。call68kの再入（import先から
 * cpu_step/cpu_runを再び呼ぶ）は状態をメモリ上に置くことで
 * そのまま跨げる。
 *
 * ビルド: tools/build-wasm-cpu.js（clang --target=wasm32）。
 * 生成物 cpu68k-wasm-bytes.js（base64）もリポジトリに置き、
 * clangの無い環境でも通常ビルドできるようにする。
 */

typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned int u32;
typedef unsigned long long u64;
typedef int i32;
typedef long long i64;

#define MEM_SIZE 0x1000000u
#define FB_ADDR 0xF00000u
#define HW_FB_ADDR 0x1F000000u
#define HW_FB_SIZE 0x10000u
#define GUEST ((u8 *)0x100000u)

#define SR_C 0x0001
#define SR_V 0x0002
#define SR_Z 0x0004
#define SR_N 0x0008
#define SR_X 0x0010

/* fault種別（cpu68k.js CPU_FAULT_KINDと対応） */
enum {
  FK_NONE = 0, FK_ILLEGAL = 1, FK_BAD_EA = 2, FK_UNSUPPORTED = 3,
  FK_IMMEDIATE_AN = 4, FK_CHK = 5, FK_DIV0 = 6, FK_STACK = 7
};
/* fault文面コード（JS側で文面を組み立てる） */
enum {
  FE_NONE = 0, FE_BAD_EA_MODE = 1, FE_BAD_CONTROL_EA = 2,
  FE_ILLEGAL_OPCODE = 3, FE_UNSUPPORTED_G0_OP = 4,
  FE_IMMEDIATE_AN = 5, FE_UNSUPPORTED_G0_KIND = 6,
  FE_UNSUPPORTED_G4_OP = 7, FE_CHK = 8, FE_DIV0 = 9,
  FE_STACK_OVERFLOW = 10
};
/* flags: JS側コールバックの有無 */
#define FL_SYSCALL 1
#define FL_PC_HOOK 2
#define FL_SUSPEND_POLL 4
#define FL_ON_FAULT 8
#define FL_IO_OVERFLOW 16

typedef struct {
  i32 d[8];
  i32 a[8];
  i32 pc;
  i32 sr;
  u64 cycles;
  i32 halted;
  i32 suspended;
  i32 stack_floor;
  i32 error_code;
  i32 error_kind;
  i32 error_param;
  i32 error_param2;
  i32 error_pc;
  i32 flags;
  i32 io_count;
  i32 io_addrs[8];
  i32 stop_requested;
  i32 stop_on_suspended;
} State;

/* JS側ラッパーはこの配置を前提にビューを張る。ずれたら
 * コンパイルで落とす。 */
_Static_assert(__builtin_offsetof(State, d) == 0, "d offset");
_Static_assert(__builtin_offsetof(State, a) == 32, "a offset");
_Static_assert(__builtin_offsetof(State, pc) == 64, "pc offset");
_Static_assert(__builtin_offsetof(State, sr) == 68, "sr offset");
_Static_assert(__builtin_offsetof(State, cycles) == 72, "cycles offset");
_Static_assert(__builtin_offsetof(State, halted) == 80, "halted offset");
_Static_assert(__builtin_offsetof(State, suspended) == 84, "suspended offset");
_Static_assert(__builtin_offsetof(State, stack_floor) == 88, "stack_floor offset");
_Static_assert(__builtin_offsetof(State, error_code) == 92, "error_code offset");
_Static_assert(__builtin_offsetof(State, error_kind) == 96, "error_kind offset");
_Static_assert(__builtin_offsetof(State, error_param) == 100, "error_param offset");
_Static_assert(__builtin_offsetof(State, error_param2) == 104, "error_param2 offset");
_Static_assert(__builtin_offsetof(State, error_pc) == 108, "error_pc offset");
_Static_assert(__builtin_offsetof(State, flags) == 112, "flags offset");
_Static_assert(__builtin_offsetof(State, io_count) == 116, "io_count offset");
_Static_assert(__builtin_offsetof(State, io_addrs) == 120, "io_addrs offset");
_Static_assert(__builtin_offsetof(State, stop_requested) == 152, "stop_requested offset");
_Static_assert(__builtin_offsetof(State, stop_on_suspended) == 156, "stop_on_suspended offset");

static State S;
/* exec中のfault発生印。再入（import先の内側step）で外側の印を
 * 汚さないよう、import呼び出しの前後で保存・復元する。 */
static int fault_pending;

__attribute__((import_module("env"), import_name("syscall")))
void imp_syscall(i32 id);
__attribute__((import_module("env"), import_name("pc_hook")))
i32 imp_pc_hook(void);
__attribute__((import_module("env"), import_name("suspend_poll")))
void imp_suspend_poll(void);
__attribute__((import_module("env"), import_name("on_fault")))
void imp_on_fault(void);
__attribute__((import_module("env"), import_name("io_read")))
i32 imp_io_read(i32 addr);

static void call_syscall(i32 id) {
  int saved = fault_pending;
  imp_syscall(id);
  fault_pending = saved;
}
static i32 call_pc_hook(void) {
  int saved = fault_pending;
  i32 r = imp_pc_hook();
  fault_pending = saved;
  return r;
}
static void call_suspend_poll(void) {
  int saved = fault_pending;
  imp_suspend_poll();
  fault_pending = saved;
}
static void call_on_fault(void) {
  int saved = fault_pending;
  imp_on_fault();
  fault_pending = saved;
}
static i32 call_io_read(i32 addr) {
  int saved = fault_pending;
  i32 r = imp_io_read(addr);
  fault_pending = saved;
  return r;
}

static i32 sx8(i32 v) { return (v & 0x80) ? v - 0x100 : v; }
static i32 sx16(i32 v) { return (v & 0x8000) ? v - 0x10000 : v; }

static void fault(i32 kind, i32 code, i32 param) {
  S.error_kind = kind;
  S.error_code = code;
  S.error_param = param;
  S.error_pc = S.pc;
  fault_pending = 1;
}

/* ---- メモリ（ビッグエンディアン、JS版と同一の境界挙動） ---- */
static u32 map_addr(u32 addr) {
  if (addr >= HW_FB_ADDR && addr < HW_FB_ADDR + HW_FB_SIZE)
    return FB_ADDR + (addr - HW_FB_ADDR);
  return addr & 0xFFFFFFu;
}
static int io_active(void) {
  return S.io_count > 0 || (S.flags & FL_IO_OVERFLOW);
}
static i32 r8(u32 addr) {
  u32 m = map_addr(addr);
  if (io_active()) {
    int hit = (S.flags & FL_IO_OVERFLOW) != 0;
    if (!hit) {
      for (int i = 0; i < S.io_count; i++)
        if ((u32)S.io_addrs[i] == m) { hit = 1; break; }
    }
    if (hit) {
      i32 v = call_io_read((i32)m);
      if (v >= 0) return v & 0xFF;
    }
  }
  return GUEST[m];
}
static i32 r16(u32 addr) {
  if (io_active() || addr >= HW_FB_ADDR)
    return (r8(addr) << 8) | r8(addr + 1);
  u32 m = addr & 0xFFFFFFu;
  if (m <= MEM_SIZE - 2) return (GUEST[m] << 8) | GUEST[m + 1];
  return GUEST[m] << 8; /* JS版: 範囲外バイトは0 */
}
static i32 r32(u32 addr) {
  if (io_active() || addr >= HW_FB_ADDR)
    return (r8(addr) << 24) | (r8(addr + 1) << 16) |
           (r8(addr + 2) << 8) | r8(addr + 3);
  u32 m = addr & 0xFFFFFFu;
  if (m <= MEM_SIZE - 4)
    return (GUEST[m] << 24) | (GUEST[m + 1] << 16) |
           (GUEST[m + 2] << 8) | GUEST[m + 3];
  i32 v = 0;
  for (u32 i = 0; i < 4; i++)
    v = (v << 8) | (m + i < MEM_SIZE ? GUEST[m + i] : 0);
  return v;
}
static void w8(u32 addr, i32 v) { GUEST[map_addr(addr)] = (u8)v; }
static void w16(u32 addr, i32 v) {
  if (addr >= HW_FB_ADDR) { w8(addr, v >> 8); w8(addr + 1, v); return; }
  u32 m = addr & 0xFFFFFFu;
  GUEST[m] = (u8)(v >> 8);
  if (m + 1 < MEM_SIZE) GUEST[m + 1] = (u8)v;
}
static void w32(u32 addr, i32 v) {
  if (addr >= HW_FB_ADDR) {
    w8(addr, (i32)((u32)v >> 24)); w8(addr + 1, v >> 16);
    w8(addr + 2, v >> 8); w8(addr + 3, v);
    return;
  }
  u32 m = addr & 0xFFFFFFu;
  for (u32 i = 0; i < 4; i++)
    if (m + i < MEM_SIZE) GUEST[m + i] = (u8)((u32)v >> (24 - 8 * i));
}

static i32 fetch16(void) { i32 v = r16((u32)S.pc); S.pc += 2; return v; }
static i32 fetch32(void) { i32 v = r32((u32)S.pc); S.pc += 4; return v; }

/* ---- CCR ---- */
static void set_flag(i32 f, int on) {
  if (on) S.sr |= f; else S.sr &= ~f;
}
static u32 size_mask(i32 size) {
  return size == 1 ? 0xFFu : size == 2 ? 0xFFFFu : 0xFFFFFFFFu;
}
static u32 size_sign(i32 size) {
  return size == 1 ? 0x80u : size == 2 ? 0x8000u : 0x80000000u;
}
static void flags_nz(i32 result, i32 size) {
  u32 r = (u32)result & size_mask(size);
  set_flag(SR_Z, r == 0);
  set_flag(SR_N, (r & size_sign(size)) != 0);
}
static void flags_add(i32 a, i32 b, i32 result, i32 size) {
  u32 mask = size_mask(size), sign = size_sign(size);
  u32 ua = (u32)a & mask, ub = (u32)b & mask;
  u32 r = (u32)result & mask;
  flags_nz(result, size);
  set_flag(SR_V, ((ua ^ r) & (ub ^ r) & sign) != 0);
  set_flag(SR_C, (u64)ua + (u64)ub > mask);
  set_flag(SR_X, (S.sr & SR_C) != 0);
}
static void flags_sub(i32 a, i32 b, i32 result, i32 size) {
  u32 mask = size_mask(size), sign = size_sign(size);
  u32 ua = (u32)a & mask, ub = (u32)b & mask;
  u32 r = (u32)result & mask;
  flags_nz(result, size);
  set_flag(SR_V, ((ua ^ ub) & (ua ^ r) & sign) != 0);
  set_flag(SR_C, ua < ub);
  set_flag(SR_X, (S.sr & SR_C) != 0);
}
static void flags_logic(i32 result, i32 size) {
  flags_nz(result, size);
  set_flag(SR_V, 0);
  set_flag(SR_C, 0);
}
static int condition(i32 cc) {
  int n = (S.sr & SR_N) != 0, z = (S.sr & SR_Z) != 0;
  int v = (S.sr & SR_V) != 0, c = (S.sr & SR_C) != 0;
  switch (cc & 0xF) {
    case 0x0: return 1;
    case 0x1: return 0;
    case 0x2: return !c && !z;
    case 0x3: return c || z;
    case 0x4: return !c;
    case 0x5: return c;
    case 0x6: return !z;
    case 0x7: return z;
    case 0x8: return !v;
    case 0x9: return v;
    case 0xA: return !n;
    case 0xB: return n;
    case 0xC: return n == v;
    case 0xD: return n != v;
    case 0xE: return !z && (n == v);
    case 0xF: return z || (n != v);
  }
  return 0;
}

/* ---- 実効アドレス ---- */
typedef struct { i32 addr; i32 reg_kind; i32 reg_n; } EA;
/* reg_kind: 0=メモリ 1=Dn 2=An 3=#imm */
static EA ea(i32 mode, i32 reg, i32 size) {
  EA e; e.addr = 0; e.reg_kind = 0; e.reg_n = 0;
  switch (mode) {
    case 0: e.reg_kind = 1; e.reg_n = reg; return e;
    case 1: e.reg_kind = 2; e.reg_n = reg; return e;
    case 2: e.addr = S.a[reg]; return e;
    case 3: {
      e.addr = S.a[reg];
      S.a[reg] += (reg == 7 && size == 1) ? 2 : size;
      return e;
    }
    case 4: {
      S.a[reg] -= (reg == 7 && size == 1) ? 2 : size;
      e.addr = S.a[reg];
      return e;
    }
    case 5: e.addr = S.a[reg] + sx16(fetch16()); return e;
    case 6: {
      i32 ext = fetch16();
      i32 disp = sx8(ext & 0xFF);
      i32 idx_reg = (ext >> 12) & 7;
      i32 idx = ((ext >> 15) & 1) ? S.a[idx_reg] : S.d[idx_reg];
      if (!((ext >> 11) & 1)) idx = sx16(idx & 0xFFFF);
      e.addr = S.a[reg] + disp + idx;
      return e;
    }
    case 7:
      switch (reg) {
        case 0: e.addr = sx16(fetch16()); return e;
        case 1: e.addr = fetch32(); return e;
        case 2: {
          i32 base = S.pc;
          e.addr = base + sx16(fetch16());
          return e;
        }
        case 3: {
          i32 base = S.pc;
          i32 ext = fetch16();
          i32 disp = sx8(ext & 0xFF);
          i32 idx_reg = (ext >> 12) & 7;
          i32 idx = ((ext >> 15) & 1) ? S.a[idx_reg] : S.d[idx_reg];
          if (!((ext >> 11) & 1)) idx = sx16(idx & 0xFFFF);
          e.addr = base + disp + idx;
          return e;
        }
        case 4: e.reg_kind = 3; return e;
      }
      break;
  }
  fault(FK_BAD_EA, FE_BAD_EA_MODE, mode);
  return e;
}
static i32 read_ea(EA e, i32 size) {
  if (e.reg_kind == 1)
    return size == 1 ? (S.d[e.reg_n] & 0xFF)
         : size == 2 ? (S.d[e.reg_n] & 0xFFFF) : S.d[e.reg_n];
  if (e.reg_kind == 2)
    return size == 2 ? (S.a[e.reg_n] & 0xFFFF) : S.a[e.reg_n];
  if (e.reg_kind == 3)
    return size == 1 ? (fetch16() & 0xFF)
         : size == 2 ? fetch16() : fetch32();
  return size == 1 ? r8((u32)e.addr)
       : size == 2 ? r16((u32)e.addr) : r32((u32)e.addr);
}
static void write_ea(EA e, i32 size, i32 v) {
  if (e.reg_kind == 1) {
    if (size == 1) S.d[e.reg_n] = (S.d[e.reg_n] & (i32)0xFFFFFF00u) | (v & 0xFF);
    else if (size == 2) S.d[e.reg_n] = (S.d[e.reg_n] & (i32)0xFFFF0000u) | (v & 0xFFFF);
    else S.d[e.reg_n] = v;
    return;
  }
  if (e.reg_kind == 2) {
    S.a[e.reg_n] = size == 2 ? sx16(v & 0xFFFF) : v;
    return;
  }
  if (size == 1) w8((u32)e.addr, v);
  else if (size == 2) w16((u32)e.addr, v);
  else w32((u32)e.addr, v);
}
static i32 ea_addr(i32 mode, i32 reg) {
  EA e = ea(mode, reg, 4);
  if (fault_pending) return 0;
  if (e.reg_kind != 0) {
    fault(FK_BAD_EA, FE_BAD_CONTROL_EA, 0);
    return 0;
  }
  return e.addr;
}
static void push32(i32 v) { S.a[7] -= 4; w32((u32)S.a[7], v); }
static i32 pop32(void) { i32 v = r32((u32)S.a[7]); S.a[7] += 4; return v; }

static const i32 SIZES[4] = {1, 2, 4, 4};

/* ---- 命令実行（JS版 exec* の移植） ---- */
static void bit_op(i32 kind, i32 bit, i32 mode, i32 reg) {
  int is_reg = mode == 0;
  i32 size = is_reg ? 4 : 1;
  i32 b = is_reg ? (bit & 31) : (bit & 7);
  EA e = ea(mode, reg, size);
  if (fault_pending) return;
  i32 v = read_ea(e, size);
  i32 mask = (i32)(1u << b);
  set_flag(SR_Z, (v & mask) == 0);
  if (kind == 1) v ^= mask;
  else if (kind == 2) v &= ~mask;
  else if (kind == 3) v |= mask;
  if (kind != 0) write_ea(e, size, v);
}

static void exec0(i32 op) {
  i32 mode = (op >> 3) & 7, reg = op & 7;
  if ((op & 0xFF00) == 0x0800) {
    i32 bit = fetch16() & 31;
    bit_op((op >> 6) & 3, bit, mode, reg);
    return;
  }
  i32 kind0 = (op >> 8) & 0xF;
  if (kind0 & 1) {
    bit_op((op >> 6) & 3, S.d[(op >> 9) & 7], mode, reg);
    return;
  }
  i32 size_code = (op >> 6) & 3;
  if (size_code == 3) {
    fault(FK_UNSUPPORTED, FE_UNSUPPORTED_G0_OP, op);
    return;
  }
  i32 size = SIZES[size_code];
  i32 kind = kind0;
  if (mode == 1 && kind != 0xC) {
    fault(FK_IMMEDIATE_AN, FE_IMMEDIATE_AN, 0);
    return;
  }
  EA imm_e; imm_e.addr = 0; imm_e.reg_kind = 3; imm_e.reg_n = 0;
  i32 imm = read_ea(imm_e, size);
  EA e = ea(mode, reg, size);
  if (fault_pending) return;
  i32 val = (mode == 1) ? 0 : read_ea(e, size);
  switch (kind) {
    case 0x0: { i32 r = val | imm; write_ea(e, size, r); flags_logic(r, size); return; }
    case 0x2: { i32 r = val & imm; write_ea(e, size, r); flags_logic(r, size); return; }
    case 0x4: { i32 r = val - imm; write_ea(e, size, r); flags_sub(val, imm, r, size); return; }
    case 0x6: { i32 r = val + imm; write_ea(e, size, r); flags_add(val, imm, r, size); return; }
    case 0xA: { i32 r = val ^ imm; write_ea(e, size, r); flags_logic(r, size); return; }
    case 0xC: { i32 r = val - imm; flags_sub(val, imm, r, size); return; }
    default: fault(FK_UNSUPPORTED, FE_UNSUPPORTED_G0_KIND, kind); return;
  }
}

static void exec_move(i32 op) {
  i32 sc = (op >> 12) & 3;
  i32 size = sc == 1 ? 1 : sc == 3 ? 2 : 4;
  i32 d_mode = (op >> 6) & 7, d_reg = (op >> 9) & 7;
  i32 s_mode = (op >> 3) & 7, s_reg = op & 7;
  EA se = ea(s_mode, s_reg, size);
  if (fault_pending) return;
  i32 val = read_ea(se, size);
  if (d_mode == 1) {
    S.a[d_reg] = size == 2 ? sx16(val & 0xFFFF) : val;
    return;
  }
  EA de = ea(d_mode, d_reg, size);
  if (fault_pending) return;
  write_ea(de, size, val);
  flags_logic(size == 1 ? sx8(val & 0xFF)
            : size == 2 ? sx16(val & 0xFFFF) : val, size);
  flags_nz(val, size);
  set_flag(SR_V, 0);
  set_flag(SR_C, 0);
}

static void exec_movem(i32 op) {
  int mem_to_reg = ((op >> 10) & 1) == 1;
  i32 size = ((op >> 6) & 1) == 1 ? 4 : 2;
  i32 mask = fetch16();
  i32 mode = (op >> 3) & 7, reg = op & 7;
  if (mem_to_reg) {
    i32 base = (mode == 3) ? S.a[reg] : ea_addr(mode, reg);
    if (fault_pending) return;
    i32 p = base;
    for (int i = 0; i < 16; i++) if (mask & (1 << i)) {
      i32 v = size == 4 ? r32((u32)p) : sx16(r16((u32)p));
      if (i < 8) S.d[i] = v; else S.a[i - 8] = v;
      p += size;
    }
    if (mode == 3) S.a[reg] = p;
    return;
  }
  if (mode == 4) {
    i32 p = S.a[reg];
    for (int i = 15; i >= 0; i--) {
      if (mask & (1 << (15 - i))) {
        p -= size;
        i32 v = i < 8 ? S.d[i] : S.a[i - 8];
        if (size == 4) w32((u32)p, v); else w16((u32)p, v & 0xFFFF);
      }
    }
    S.a[reg] = p;
    return;
  }
  i32 p = ea_addr(mode, reg);
  if (fault_pending) return;
  for (int i = 0; i < 16; i++) if (mask & (1 << i)) {
    i32 v = i < 8 ? S.d[i] : S.a[i - 8];
    if (size == 4) w32((u32)p, v); else w16((u32)p, v & 0xFFFF);
    p += size;
  }
}

static void exec4(i32 op) {
  i32 mode = (op >> 3) & 7, reg = op & 7;
  if (op == 0x4E71) return;
  if (op == 0x4E70) return;
  if (op == 0x4E72) { S.halted = 1; return; }
  if (op == 0x4E75) { S.pc = pop32(); return; }
  if (op == 0x4E73) { S.pc = pop32(); return; }
  if ((op & 0xFFC0) == 0x4E80) {
    i32 addr = ea_addr(mode, reg);
    if (fault_pending) return;
    i32 ret = S.pc;
    push32(ret);
    S.pc = addr;
    return;
  }
  if ((op & 0xFFC0) == 0x4EC0) {
    i32 addr = ea_addr(mode, reg);
    if (fault_pending) return;
    S.pc = addr;
    return;
  }
  if ((op & 0xFFF0) == 0x4E40) {
    i32 n = op & 0xF;
    if (n == 15) {
      i32 w = r16((u32)S.pc);
      if ((w & 0xF000) == 0xA000) {
        S.pc = (S.pc + 2) & 0xFFFFFF;
        if (S.flags & FL_SYSCALL) call_syscall(w & 0xFFF);
        return;
      }
    }
    if (S.flags & FL_SYSCALL) call_syscall(0x100 + n);
    return;
  }
  if ((op & 0xFFF8) == 0x4E50) {
    i32 an = op & 7;
    i32 disp = sx16(fetch16());
    push32(S.a[an]);
    S.a[an] = S.a[7];
    S.a[7] += disp;
    return;
  }
  if ((op & 0xFFF8) == 0x4E58) {
    i32 an = op & 7;
    S.a[7] = S.a[an];
    S.a[an] = pop32();
    return;
  }
  if ((op & 0xF1C0) == 0x41C0) {
    i32 addr = ea_addr(mode, reg);
    if (fault_pending) return;
    S.a[(op >> 9) & 7] = addr;
    return;
  }
  if ((op & 0xF1C0) == 0x4180) {
    fault(FK_CHK, FE_CHK, 0);
    return;
  }
  if (((op & 0xFFC0) == 0x4880 || (op & 0xFFC0) == 0x48C0) &&
      ((op >> 3) & 7) == 0) {
    i32 n = op & 7;
    if (((op >> 6) & 7) == 2) {
      S.d[n] = (S.d[n] & (i32)0xFFFF0000u) | (sx8(S.d[n] & 0xFF) & 0xFFFF);
      flags_logic(sx16(S.d[n] & 0xFFFF), 2);
    } else {
      S.d[n] = sx16(S.d[n] & 0xFFFF);
      flags_logic(S.d[n], 4);
    }
    return;
  }
  if ((op & 0xFFC0) == 0x4840) {
    if ((op & 0xFFF8) == 0x4840) {
      i32 n = op & 7;
      i32 v = S.d[n];
      S.d[n] = (i32)(((u32)(v & 0xFFFF) << 16) | ((u32)v >> 16));
      flags_logic(S.d[n], 4);
      return;
    }
    i32 addr = ea_addr(mode, reg);
    if (fault_pending) return;
    push32(addr);
    return;
  }
  if ((op & 0xFF00) == 0x4A00) {
    i32 size = SIZES[(op >> 6) & 3];
    EA e = ea(mode, reg, size);
    if (fault_pending) return;
    flags_logic(read_ea(e, size), size);
    return;
  }
  if ((op & 0xFF00) == 0x4200) {
    i32 size = SIZES[(op >> 6) & 3];
    EA e = ea(mode, reg, size);
    if (fault_pending) return;
    write_ea(e, size, 0);
    set_flag(SR_Z, 1); set_flag(SR_N, 0);
    set_flag(SR_V, 0); set_flag(SR_C, 0);
    return;
  }
  if ((op & 0xFF00) == 0x4400) {
    i32 size = SIZES[(op >> 6) & 3];
    EA e = ea(mode, reg, size);
    if (fault_pending) return;
    i32 v = read_ea(e, size);
    i32 r = -v;
    write_ea(e, size, r);
    flags_sub(0, v, r, size);
    return;
  }
  if ((op & 0xFF00) == 0x4600) {
    i32 size = SIZES[(op >> 6) & 3];
    EA e = ea(mode, reg, size);
    if (fault_pending) return;
    i32 r = ~read_ea(e, size);
    write_ea(e, size, r);
    flags_logic(r, size);
    return;
  }
  if ((op & 0xFF00) == 0x4000) {
    i32 size = SIZES[(op >> 6) & 3];
    EA e = ea(mode, reg, size);
    if (fault_pending) return;
    i32 v = read_ea(e, size);
    i32 x = (S.sr & SR_X) ? 1 : 0;
    i32 r = -v - x;
    write_ea(e, size, r);
    int z_was = (S.sr & SR_Z) != 0;
    flags_sub(0, v + x, r, size);
    if (r != 0) set_flag(SR_Z, 0);
    else if (z_was) set_flag(SR_Z, 1);
    return;
  }
  if ((op & 0xFB80) == 0x4880) { exec_movem(op); return; }
  fault(FK_UNSUPPORTED, FE_UNSUPPORTED_G4_OP, op);
}

static void exec5(i32 op) {
  i32 size_code = (op >> 6) & 3;
  i32 mode = (op >> 3) & 7, reg = op & 7;
  if (size_code == 3) {
    if (mode == 1) {
      i32 cc = (op >> 8) & 0xF;
      i32 disp_addr = S.pc;
      i32 disp = sx16(fetch16());
      if (!condition(cc)) {
        i32 dn = op & 7;
        i32 cnt = ((S.d[dn] & 0xFFFF) - 1) & 0xFFFF;
        S.d[dn] = (S.d[dn] & (i32)0xFFFF0000u) | cnt;
        if (cnt != 0xFFFF) S.pc = disp_addr + disp;
      }
      return;
    }
    i32 cc = (op >> 8) & 0xF;
    EA e = ea(mode, reg, 1);
    if (fault_pending) return;
    write_ea(e, 1, condition(cc) ? 0xFF : 0x00);
    return;
  }
  i32 size = SIZES[size_code];
  i32 data = (op >> 9) & 7;
  if (data == 0) data = 8;
  int is_sub = ((op >> 8) & 1) == 1;
  EA e = ea(mode, reg, size);
  if (fault_pending) return;
  if (mode == 1) {
    S.a[reg] = is_sub ? S.a[reg] - data : S.a[reg] + data;
    return;
  }
  i32 v = read_ea(e, size);
  i32 r = is_sub ? v - data : v + data;
  write_ea(e, size, r);
  if (is_sub) flags_sub(v, data, r, size);
  else flags_add(v, data, r, size);
}

static void exec6(i32 op) {
  i32 cc = (op >> 8) & 0xF;
  i32 disp = sx8(op & 0xFF);
  i32 op_addr = S.pc - 2;
  if ((op & 0xFF) == 0) disp = sx16(fetch16());
  else if ((op & 0xFF) == 0xFF) disp = fetch32();
  if (cc == 1) {
    push32(S.pc);
    S.pc = op_addr + 2 + disp;
    return;
  }
  if (cc == 0 || condition(cc)) S.pc = op_addr + 2 + disp;
}

static void exec_arith(i32 op, int is_add) {
  i32 dn = (op >> 9) & 7;
  i32 dir = (op >> 8) & 1;
  i32 size_code = (op >> 6) & 3;
  i32 mode = (op >> 3) & 7, reg = op & 7;
  if (size_code == 3) {
    i32 size = dir == 1 ? 4 : 2;
    EA e = ea(mode, reg, size);
    if (fault_pending) return;
    i32 v = read_ea(e, size);
    if (size == 2) v = sx16(v & 0xFFFF);
    S.a[dn] = is_add ? S.a[dn] + v : S.a[dn] - v;
    return;
  }
  i32 size = SIZES[size_code];
  if (dir == 1 && (mode == 0 || mode == 1)) {
    /* ADDX/SUBX */
    i32 x = (S.sr & SR_X) ? 1 : 0;
    u32 mask = size_mask(size), sign = size_sign(size);
    u32 av, bv;
    if (mode == 0) {
      av = (u32)S.d[reg] & mask;
      bv = (u32)S.d[dn] & mask;
    } else {
      S.a[reg] -= (reg == 7 && size == 1) ? 2 : size;
      S.a[dn] -= (dn == 7 && size == 1) ? 2 : size;
      EA ea1; ea1.addr = S.a[reg]; ea1.reg_kind = 0; ea1.reg_n = 0;
      EA ea2; ea2.addr = S.a[dn]; ea2.reg_kind = 0; ea2.reg_n = 0;
      av = (u32)read_ea(ea1, size) & mask;
      bv = (u32)read_ea(ea2, size) & mask;
    }
    i64 r;
    if (is_add) {
      r = (i64)bv + (i64)av + x;
      int carry = r > (i64)mask;
      set_flag(SR_C, carry);
      set_flag(SR_X, carry);
      set_flag(SR_V, ((~(bv ^ av) & (bv ^ (u32)r)) & sign) != 0);
    } else {
      r = (i64)bv - (i64)av - x;
      int borrow = r < 0;
      set_flag(SR_C, borrow);
      set_flag(SR_X, borrow);
      set_flag(SR_V, (((bv ^ av) & (bv ^ (u32)r)) & sign) != 0);
    }
    u32 ur = (u32)r & mask;
    if (ur != 0) set_flag(SR_Z, 0);
    set_flag(SR_N, (ur & sign) != 0);
    if (mode == 0) {
      if (size == 4) S.d[dn] = (i32)ur;
      else S.d[dn] = (S.d[dn] & ~(i32)mask) | (i32)ur;
    } else {
      EA e; e.addr = S.a[dn]; e.reg_kind = 0; e.reg_n = 0;
      write_ea(e, size, (i32)ur);
    }
    return;
  }
  if (dir == 0) {
    EA e = ea(mode, reg, size);
    if (fault_pending) return;
    i32 v = read_ea(e, size);
    i32 a = S.d[dn];
    i32 r = is_add ? a + v : a - v;
    EA de; de.addr = 0; de.reg_kind = 1; de.reg_n = dn;
    write_ea(de, size, r);
    if (is_add) flags_add(a, v, r, size);
    else flags_sub(a, v, r, size);
  } else {
    EA e = ea(mode, reg, size);
    if (fault_pending) return;
    i32 v = read_ea(e, size);
    i32 b = S.d[dn];
    i32 r = is_add ? v + b : v - b;
    write_ea(e, size, r);
    if (is_add) flags_add(v, b, r, size);
    else flags_sub(v, b, r, size);
  }
}

static void exec_cmp_eor(i32 op) {
  i32 dn = (op >> 9) & 7;
  i32 size_code = (op >> 6) & 3;
  i32 mode = (op >> 3) & 7, reg = op & 7;
  i32 top = (op >> 8) & 1;
  if (size_code == 3) {
    i32 size = top == 1 ? 4 : 2;
    EA e = ea(mode, reg, size);
    if (fault_pending) return;
    i32 v = read_ea(e, size);
    if (size == 2) v = sx16(v & 0xFFFF);
    i32 a = S.a[dn];
    flags_sub(a, v, a - v, 4);
    return;
  }
  i32 size = SIZES[size_code];
  if (top == 1 && mode != 1) {
    EA e = ea(mode, reg, size);
    if (fault_pending) return;
    i32 v = read_ea(e, size);
    i32 r = v ^ S.d[dn];
    write_ea(e, size, r);
    flags_logic(r, size);
    return;
  }
  EA e = ea(mode, reg, size);
  if (fault_pending) return;
  i32 v = read_ea(e, size);
  i32 a = S.d[dn];
  flags_sub(a, v, a - v, size);
}

static void exec_logic_mul_div(i32 op, int is_or) {
  if (!is_or && ((op >> 8) & 1) == 1) {
    i32 exg = (op >> 3) & 0x1F;
    if (exg == 0x08 || exg == 0x09 || exg == 0x11) {
      i32 rx = (op >> 9) & 7, ry = op & 7;
      if (exg == 0x08) { i32 t = S.d[rx]; S.d[rx] = S.d[ry]; S.d[ry] = t; }
      else if (exg == 0x09) { i32 t = S.a[rx]; S.a[rx] = S.a[ry]; S.a[ry] = t; }
      else { i32 t = S.d[rx]; S.d[rx] = S.a[ry]; S.a[ry] = t; }
      return;
    }
  }
  i32 dn = (op >> 9) & 7;
  i32 dir = (op >> 8) & 1;
  i32 size_code = (op >> 6) & 3;
  i32 mode = (op >> 3) & 7, reg = op & 7;
  if (size_code == 3) {
    EA e = ea(mode, reg, 2);
    if (fault_pending) return;
    i32 v = read_ea(e, 2) & 0xFFFF;
    if (is_or) {
      if (v == 0) {
        fault(FK_DIV0, FE_DIV0, 0);
        return;
      }
      if (dir == 0) {
        u32 dividend = (u32)S.d[dn];
        u32 q = dividend / (u32)v, r = dividend % (u32)v;
        if (q > 0xFFFF) {
          set_flag(SR_V, 1);
          set_flag(SR_C, 0);
          return;
        }
        S.d[dn] = (i32)((r << 16) | q);
        flags_logic((i32)q, 2);
      } else {
        i64 sv = sx16(v), sd = S.d[dn];
        i64 q = sd / sv, r = sd % sv;
        if (q > 32767 || q < -32768) {
          set_flag(SR_V, 1);
          set_flag(SR_C, 0);
          return;
        }
        S.d[dn] = (i32)(((u32)(r & 0xFFFF) << 16) | (u32)(q & 0xFFFF));
        flags_logic((i32)(q & 0xFFFF), 2);
      }
    } else {
      i32 r;
      if (dir == 0) r = (i32)((u32)(S.d[dn] & 0xFFFF) * (u32)v);
      else r = sx16(S.d[dn] & 0xFFFF) * sx16(v);
      S.d[dn] = r;
      flags_logic(r, 4);
    }
    return;
  }
  i32 size = SIZES[size_code];
  if (dir == 0) {
    EA e = ea(mode, reg, size);
    if (fault_pending) return;
    i32 v = read_ea(e, size);
    i32 r = is_or ? (S.d[dn] | v) : (S.d[dn] & v);
    EA de; de.addr = 0; de.reg_kind = 1; de.reg_n = dn;
    write_ea(de, size, r);
    flags_logic(r, size);
  } else {
    EA e = ea(mode, reg, size);
    if (fault_pending) return;
    i32 v = read_ea(e, size);
    i32 r = is_or ? (v | S.d[dn]) : (v & S.d[dn]);
    write_ea(e, size, r);
    flags_logic(r, size);
  }
}

static void shift_one_raw(i32 kind, i32 dir, u32 v, i32 size,
                          u32 *out_v, int *out_c) {
  i32 bits = size * 8;
  u32 sign = 1u << (bits - 1);
  u32 mask = size == 4 ? 0xFFFFFFFFu : ((1u << bits) - 1);
  v &= mask;
  if (dir == 1) {
    int c = (v & sign) != 0;
    *out_c = c;
    if (kind == 0 || kind == 1) *out_v = (v << 1) & mask;
    else if (kind == 2)
      *out_v = ((v << 1) | ((S.sr & SR_X) ? 1u : 0u)) & mask;
    else *out_v = ((v << 1) | (c ? 1u : 0u)) & mask;
  } else {
    int c = (v & 1) != 0;
    *out_c = c;
    if (kind == 0) *out_v = ((v & sign) | (v >> 1)) & mask;
    else if (kind == 1) *out_v = (v >> 1) & mask;
    else if (kind == 2)
      *out_v = (((S.sr & SR_X) ? sign : 0u) | (v >> 1)) & mask;
    else *out_v = ((c ? sign : 0u) | (v >> 1)) & mask;
  }
}

static void exec_shift(i32 op) {
  i32 size_code = (op >> 6) & 3;
  i32 dir = (op >> 8) & 1;
  if (size_code == 3) {
    i32 kind = (op >> 9) & 3;
    i32 mode = (op >> 3) & 7, reg = op & 7;
    EA e = ea(mode, reg, 2);
    if (fault_pending) return;
    u32 v = (u32)read_ea(e, 2) & 0xFFFF;
    u32 r; int c;
    shift_one_raw(kind, dir, v, 2, &r, &c);
    flags_nz((i32)r, 2);
    set_flag(SR_C, c);
    set_flag(SR_X, c);
    set_flag(SR_V, 0);
    write_ea(e, 2, (i32)r);
    return;
  }
  i32 size = SIZES[size_code];
  i32 kind = (op >> 3) & 3;
  i32 dn = op & 7;
  i32 count;
  if (((op >> 5) & 1) == 1) count = S.d[(op >> 9) & 7] & 63;
  else {
    count = (op >> 9) & 7;
    if (count == 0) count = 8;
  }
  EA de; de.addr = 0; de.reg_kind = 1; de.reg_n = dn;
  u32 r = (u32)read_ea(de, size) & size_mask(size);
  int carry = 0;
  for (i32 i = 0; i < count; i++) {
    u32 nv; int c;
    shift_one_raw(kind, dir, r, size, &nv, &c);
    r = nv;
    carry = c;
    if (kind == 2) set_flag(SR_X, carry);
  }
  if (count == 0) carry = 0;
  write_ea(de, size, (i32)r);
  flags_nz((i32)r, size);
  set_flag(SR_V, 0);
  set_flag(SR_C, carry);
  if (kind != 3) set_flag(SR_X, carry);
}

static void exec(i32 op) {
  i32 hi = (op >> 12) & 0xF;
  switch (hi) {
    case 0x0: exec0(op); return;
    case 0x1: case 0x2: case 0x3: exec_move(op); return;
    case 0x4: exec4(op); return;
    case 0x5: exec5(op); return;
    case 0x6: exec6(op); return;
    case 0x7: {
      i32 v = sx8(op & 0xFF);
      S.d[(op >> 9) & 7] = v;
      flags_logic(v, 4);
      return;
    }
    case 0x8: exec_logic_mul_div(op, 1); return;
    case 0x9: exec_arith(op, 0); return;
    case 0xB: exec_cmp_eor(op); return;
    case 0xC: exec_logic_mul_div(op, 0); return;
    case 0xD: exec_arith(op, 1); return;
    case 0xE: exec_shift(op); return;
    case 0xA: {
      if (S.flags & FL_SYSCALL) call_syscall(op & 0x0FFF);
      else S.halted = 1;
      return;
    }
    default:
      fault(FK_ILLEGAL, FE_ILLEGAL_OPCODE, op);
      return;
  }
}

/* ---- 入口 ---- */
__attribute__((export_name("cpu_init")))
void cpu_init(void) {
  for (int i = 0; i < 8; i++) { S.d[i] = 0; S.a[i] = 0; }
  S.pc = 0;
  S.sr = 0x2700;
  S.cycles = 0;
  S.halted = 0;
  S.suspended = 0;
  S.stack_floor = 0;
  S.error_code = 0;
  S.error_kind = 0;
  S.error_param = 0;
  S.error_param2 = 0;
  S.error_pc = 0;
  S.flags = 0;
  S.io_count = 0;
  S.stop_requested = 0;
  S.stop_on_suspended = 0;
  fault_pending = 0;
}

__attribute__((export_name("cpu_state_ptr")))
i32 cpu_state_ptr(void) { return (i32)(unsigned long)&S; }

__attribute__((export_name("cpu_guest_ptr")))
i32 cpu_guest_ptr(void) { return 0x100000; }

__attribute__((export_name("cpu_step")))
void cpu_step(void) {
  if (S.suspended) {
    if (S.flags & FL_SUSPEND_POLL) call_suspend_poll();
    return;
  }
  if (S.halted) return;
  if (S.stack_floor) {
    u32 sp = (u32)S.a[7];
    if (sp < (u32)S.stack_floor || sp >= MEM_SIZE) {
      S.halted = 1;
      S.error_kind = FK_STACK;
      S.error_code = FE_STACK_OVERFLOW;
      S.error_param = (i32)sp;
      S.error_param2 = S.stack_floor;
      S.error_pc = S.pc;
      if (S.flags & FL_ON_FAULT) call_on_fault();
      return;
    }
  }
  if ((u32)S.pc >= MEM_SIZE && (S.flags & FL_PC_HOOK) && call_pc_hook()) {
    S.cycles += 4;
    return;
  }
  i32 op = fetch16();
  S.cycles += 4;
  if ((S.cycles & 0xFFF) == 0) w32(0xFF0010u, (i32)S.cycles);
  fault_pending = 0;
  exec(op);
  if (fault_pending) {
    fault_pending = 0;
    S.halted = 1;
    if (S.flags & FL_ON_FAULT) call_on_fault();
  }
}

__attribute__((export_name("cpu_run")))
i32 cpu_run(i32 max_steps) {
  i32 n = 0;
  while (!S.halted && !S.stop_requested && n < max_steps) {
    cpu_step();
    n++;
    if (S.stop_on_suspended && S.suspended) break;
  }
  /* 停止要求はrun()が消費する。残すと次のrun()が即座に
   * 0ステップで返り続け、ページのフレームループが止まる
   * （memo-open-speed drift holdで顕在化）。 */
  S.stop_requested = 0;
  return n;
}
