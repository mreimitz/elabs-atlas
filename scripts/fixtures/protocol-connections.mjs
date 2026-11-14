/** All authored connection forms; reusable across managed and offline snapshot tests. */
export function protocolConnectionFixtures(reference, protocol = "HTTPS 443") {
  const fields = `protocol: ${JSON.stringify(protocol)}, protocolRef: ${reference}, secure: tls`;
  return [
    { kind: "architecture", edges: 1, text: `diagram: "1"\nnodes: [{id: a, title: A}, {id: b, title: B}]\nflows:\n  - a -> b: {label: Exchange, ${fields}}\n` },
    { kind: "sequence", edges: 1, text: `diagram: "2"\nkind: sequence\nparticipants: [{id: a, title: A}, {id: b, title: B}]\nmessages:\n  - a -> b: {label: Exchange, ${fields.replace("secure:", "security:")}}\n` },
    { kind: "marketecture", edges: 1, text: `diagram: "2"\nkind: marketecture\nregions:\n  - id: main\n    type: row\n    children: [{id: a, label: A}, {id: b, label: B}]\narrows:\n  - a -> b: {label: Exchange, ${fields}}\n` },
    { kind: "process", edges: 2, text: `diagram: "2"\nkind: process\nsteps:\n  - {id: a, title: A}\n  - {id: b, title: B}\n  - {id: annotation, type: annotation, title: Exchange note, at: b, ${fields}}\nnext:\n  - a -> b: {label: Exchange, ${fields}}\n` },
    { kind: "erd", edges: 1, text: `diagram: "2"\nkind: erd\nentities:\n  - {name: a, columns: [id int pk]}\n  - {name: b, columns: [id int pk, a_id int fk]}\nrelations:\n  - b.a_id -> a.id: {label: Exchange, ${fields}}\n` },
    { kind: "tree", edges: 2, text: `diagram: "2"\nkind: tree\nnodes:\n  - id: a\n    title: A\n    children:\n      - {id: b, title: B, linkLabel: Exchange, ${fields}}\ncross:\n  - b -> a: {label: Return, ${fields}}\n` },
  ];
}
