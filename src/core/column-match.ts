// An edge between two tables that names no columns is joined to the foreign key and primary key it evidently means, by
// the column's name. Anything doubtful is left joining the tables and reported: a wrong column reads as a fact.

export interface KeyTable {
  key: string;
  /** What the table is called in a message. */
  name: string;
  /** The names a foreign key can refer to it by: its id and its label. */
  names: string[];
  columns: Array<{ name: string; marker?: string }>;
}
export interface KeyEdge { from: string; to: string; label?: string; fromColumn?: string; toColumn?: string; cardinality?: { from?: string; to?: string } }
export interface Join {
  fromColumn?: string; toColumn?: string;
  /** Which columns were matched, the foreign key first. */
  matched?: string;
  /** The same columns are already joined by an edge with this label. */
  duplicate?: boolean;
  warning?: string;
}

const marked = (column: { marker?: string }, key: 'PK' | 'FK'): boolean => (column.marker ?? '').toUpperCase().split(/[^A-Z]+/).includes(key);

const wordsOf = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().replace(/[^a-z0-9]+/g, '');
const singular = (word: string): string => word.replace(/ies$/, 'y').replace(/(ss|x|ch|sh)es$/, '$1').replace(/([^s])s$/, '$1');

// "account_id" fits "Account", and "GitHub account" by its last word; not "account_history", whose words are one identifier.
function fits(column: string, table: KeyTable): boolean {
  const stem = singular(wordsOf(column.replace(/(_id|_uuid|_fk|_key|Id|ID|Uuid)$/, '')));
  return !!stem && table.names.some(name => {
    const words = name.split('\n')[0]!.trim().split(/[\s.]+/);
    return words.some((_, i) => singular(wordsOf(words.slice(i).join(' '))) === stem);
  });
}

const many = (cardinality: string | undefined): boolean => !!cardinality?.endsWith('many');
const samePair = (a: KeyEdge, b: KeyEdge): boolean => (a.from === b.from && a.to === b.to) || (a.from === b.to && a.to === b.from);
const uses = (edge: KeyEdge, table: string, column: string): boolean => (edge.from === table && edge.fromColumn === column) || (edge.to === table && edge.toColumn === column);

/** What to do with each of `edges` that names no column, beside the edges `there` already. Edges of other nodes get nothing. */
export function joinByName(tables: ReadonlyMap<string, KeyTable>, edges: readonly KeyEdge[], there: readonly KeyEdge[] = []): Array<Join | undefined> {
  return edges.map(edge => {
    const [from, to] = [tables.get(edge.from), tables.get(edge.to)];
    if (!from || !to || from === to || edge.fromColumn !== undefined || edge.toColumn !== undefined) return undefined;
    const { cardinality } = edge;
    if (many(cardinality?.from) && many(cardinality?.to)) return undefined;

    // Every key that could mean the other table: those that name it, and those named for a role, which name no table at all.
    const keysOf = [[from, to], [to, from]].flatMap(([holder, target]) => holder!.columns.filter(column => marked(column, 'FK'))
      .map(column => ({ holder: holder!, target: target!, column: column.name, meant: [...tables.values()].filter(table => fits(column.name, table)) })));
    const fitting = keysOf.filter(key => key.meant.includes(key.target));
    const others = [...there, ...edges.filter(other => other !== edge)];
    const [only] = fitting;
    if (fitting.length === 1 && only && only.meant.length === 1) {
      const { holder, target, column } = only;
      const keys = target.columns.filter(c => marked(c, 'PK'));
      const forward = holder === from;
      // "Many" at the referenced end only says the reference runs the other way from what the column's name suggests.
      const against = many(forward ? cardinality?.to : cardinality?.from) && !many(forward ? cardinality?.from : cardinality?.to);
      if (keys.length === 1 && !against) {
        const columns = forward ? { fromColumn: column, toColumn: keys[0]!.name } : { fromColumn: keys[0]!.name, toColumn: column };
        const taken = others.filter(other => uses(other, holder.key, column));
        if (taken.some(o => o.from === edge.from && o.to === edge.to && o.fromColumn === columns.fromColumn && o.toColumn === columns.toColumn && (o.label ?? '') === (edge.label ?? ''))) return { ...columns, duplicate: true };
        // A key no other edge uses, named for a role, may be the one meant ("approved by": approver_id, not user_id).
        // Not one on the "one" side of a many-to-one: a reference is held by the many.
        const at = (table: KeyTable): boolean => many(table === from ? cardinality?.from : cardinality?.to);
        const role = keysOf.some(key => !key.meant.length && !(at(key.target) && !at(key.holder)) && !others.some(other => uses(other, key.holder.key, key.column)));
        if (!taken.length && !role && !others.some(o => samePair(o, edge) && o.fromColumn === undefined && o.toColumn === undefined)) {
          return { ...columns, matched: `${holder.name}.${column} → ${target.name}.${keys[0]!.name}` };
        }
      }
    }
    // A key that plainly refers to a third table is not a candidate for this edge.
    const candidates = [from, to].flatMap(table => table.columns.filter(column => {
      if (!marked(column, 'FK')) return false;
      const meant = [...tables.values()].filter(t => fits(column.name, t));
      return !meant.length || meant.includes(from) || meant.includes(to);
    }).map(column => `${table.name}.${column.name}`));
    return candidates.length
      ? { warning: `The edge from "${from.name}" to "${to.name}" joins the tables, not columns: which columns it means is not clear (foreign key columns: ${candidates.join(', ')}). Give fromColumn and toColumn to join them` }
      : undefined;
  });
}
