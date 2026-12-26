import type { ReactNode } from 'react';

export function ManagementTable({label,heads,rows}: {
  label:string;heads:readonly string[];rows:readonly {id:string;cells:readonly ReactNode[]}[];
}) {
  return <div className="cs-source-frame cs-demo-table cs-management-table" role="region" tabIndex={0} aria-label={label}>
    <table>
      <thead><tr>{heads.map(head=><th key={head} scope="col">{head}</th>)}</tr></thead>
      <tbody>{rows.map(({id,cells})=><tr key={id}>{cells.map((cell,index)=><td key={heads[index]}>{cell}</td>)}</tr>)}</tbody>
    </table>
  </div>;
}
