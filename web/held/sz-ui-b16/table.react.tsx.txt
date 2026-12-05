import type { ReactNode } from 'react';

export interface TableRow {
  readonly header: ReactNode;
  readonly value: ReactNode;
}

export interface TableProps {
  /** Visually hidden, for example "Round statistics". */
  readonly caption: string;
  readonly rows: readonly TableRow[];
  /** The Controls table: Action and Input. */
  readonly columnHeaders?: readonly [string, string];
}

/** Two columns at every breakpoint. The table never computes a statistic; the caller supplies the text. */
export function Table(props: TableProps) {
  const { caption, rows, columnHeaders } = props;
  return (
    <table className="sz-table">
      <caption className="sz-visually-hidden">{caption}</caption>
      {columnHeaders !== undefined ? (
        <thead>
          <tr>
            <th scope="col">{columnHeaders[0]}</th>
            <th scope="col">{columnHeaders[1]}</th>
          </tr>
        </thead>
      ) : null}
      <tbody>
        {rows.map((row, i) => (
          <tr key={i}>
            <th scope="row">{row.header}</th>
            <td>{row.value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
