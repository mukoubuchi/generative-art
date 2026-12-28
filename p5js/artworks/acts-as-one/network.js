import { mulberry32 } from "../shared/random.js";

// The random choices are repeatable so a frame has the same history on every visit.
// Reject the short last block of 32-bit words before taking a remainder.
export function lottery(seed) {
  const random = mulberry32(seed);
  return size => {
    const limit = 0x100000000 - 0x100000000 % size;
    let x;
    do {
      x = random() * 0x100000000;
    } while (x >= limit);
    return x % size;
  };
}

// Greene, Nijenhuis and Wilf. Start at a uniform live cell and walk down
// or right, choosing uniformly among all the cells in the two arms.
export function corner(cell, rows, columns, draw) {
  const n = rows.length;
  let i = Math.floor(cell / n), j = cell % n;
  for (;;) {
    const right = rows[i] - j - 1, below = columns[j] - i - 1;
    if (right + below === 0) return i * n + j;
    const step = draw(right + below);
    if (step < right) j += step + 1;
    else i += step - right + 1;
  }
}

export function tableau(n, draw) {
  const rows = Int32Array.from({ length: n }, (_, i) => n - i - 1);
  const columns = rows.slice();
  const cells = new Int32Array(n * (n - 1) / 2);
  const index = new Int32Array(n * n);
  const order = new Int32Array(cells.length);
  let size = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < rows[i]; j++) {
      index[i * n + j] = size;
      cells[size++] = i * n + j;
    }
  }
  while (size) {
    const c = corner(cells[draw(size)], rows, columns, draw);
    rows[Math.floor(c / n)]--;
    columns[c % n]--;
    // Remove the corner by filling its vacancy with the last live cell.
    order[--size] = c;
    cells[index[c]] = cells[size];
    index[cells[size]] = index[c];
  }
  return order;
}

// Edelman-Greene on the staircase. The location of each label lets us
// find the next maximum without a search. Slide the larger predecessor
// into each hole. Decrease the new minimum instead of raising every label.
export function swaps(n, order) {
  const count = order.length, stride = n + 1, origin = stride + 1;
  const board = new Int32Array(stride * stride).fill(-count - 1);
  const where = new Int32Array(count + 1);
  const word = new Uint16Array(count);
  for (let k = 0; k < count; k++) {
    const cell = order[k];
    const pos = origin + Math.floor(cell / n) * stride + cell % n;
    board[pos] = k + 1;
    where[k + 1] = pos;
  }
  for (let k = 0; k < count; k++) {
    let hole = where[count - k];
    word[k] = hole % stride - 1; // zero-based left place of the swap
    while (hole !== origin) {
      const above = hole - stride, left = hole - 1;
      const from = board[above] > board[left] ? above : left;
      const value = board[from];
      board[hole] = value;
      if (value > 0) where[value] = hole;
      hole = from;
    }
    board[origin] = -k;
  }
  return word;
}
