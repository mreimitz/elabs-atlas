/**
 * How a chart writes numbers, dates and the words it makes itself (DG-559). Pure and React free.
 *
 * A column may have a `format`, a chart a `language`; the two together are its "writing"
 * (`{ format?, language? }`). A chart with neither is written as every chart was before they
 * existed: plain digits, English months, English words. With one of them, separators and short
 * forms (`1.2K`, `1,2 Mio.`) come from the language through `Intl`, which the chart library
 * uses for its axes too, so a figure and an axis agree. Nothing depends on the reader's own
 * locale or time zone.
 *
 * Exports
 * - `chartWords(language)` the words of a language, each a template with `{name}` places;
 *   `sayChart(template, places)` fills one.
 * - `chartLocale(language)` the locale `Intl` and the chart library are given.
 * - `chartDecimalMark(language)` the mark before the decimals: `.` or `,`.
 * - `writeChartNumber(size, { format, language, decimals })` a number without its sign.
 * - `writtenDecimals({ format, decimals })` the decimals a number is rounded to.
 * - `writeChartDate(text, { format, language })` a date cell as a reader reads it.
 * - `hasWriting(writing)` whether there is a format or a language at all.
 */

/** What `Intl` is given for each language; English is written as the charts always were. */
const LOCALES = Object.freeze({
  en: "en-US",
  de: "de-DE",
  fr: "fr-FR",
  es: "es-ES",
  it: "it-IT",
  pt: "pt-PT",
  nl: "nl-NL",
});

const QUARTERS = Object.freeze({ fr: "T", es: "T", it: "T", pt: "T", nl: "K" });

/** Months written here: English as charts always had them; `Intl` writes Portuguese in digits. */
const MONTHS = Object.freeze({
  en: "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" "),
  pt: "jan. fev. mar. abr. mai. jun. jul. ago. set. out. nov. dez.".split(" "),
});

const WORDS = Object.freeze({
  en: Object.freeze({
    noData: "No data",
    percentagePoints: "pp",
    change: "{name}, change {span}",
    total: "{name}, total {span}",
    peak: "{name}, peak ({x})",
    peakUntil: "{name}, peak until {at} ({x})",
    belowCount: "of {count} below {line} ({value})",
    referenceLine: "the reference line",
    noReferenceLine: "No reference line is shown",
    lowest: "Lowest",
    highest: "Highest",
    average: "Average",
    averageLast: "Average at the last point",
    largestGain: "Largest gain",
    largestGainUntil: "Largest gain until {at}",
    noValues: "{name}: no values.",
    fromTo: "from {from} ({start}) to {to} ({end})",
    endsOn: "ends on {line} ({value})",
    endsBelow: "ends below {line} ({value})",
    endsAbove: "ends above {line} ({value})",
    emphasised: "emphasised",
    noteAt: "Note at {x}: {text}",
    onLine: "On {line}",
    belowLine: "{distance} below {line}",
    aboveLine: "{distance} above {line}",
    noValue: "No value",
    hasNoValue: "{name} no value",
    comparedWith: "{change} vs {name}",
    moreFigures: "{count} more in the data",
    segment: "{name}: {from} to {to}",
    markAt: "At {value}",
    limitAt: "Limit at {value}",
    axisShortened: "The axis is shortened after {value}",
    range: "Range",
    rose: "rose by {size}",
    fell: "fell by {size}",
    unchanged: "did not change",
    atLine: "on {line}",
    low: "{name}, lowest ({x})",
    lowUntil: "{name}, lowest until {at} ({x})",
    gap: "{name}, gap to {line} ({value})",
    largestPart: "Largest part",
    suggestPoint:
      "{emphasis.name} stands out: {emphasis.value} ({emphasis.at})",
    suggestPointOne: "{emphasis.at} stands out: {emphasis.value}",
    suggestChange: "{latest.name} {change.text} since {change.from}",
    suggestGap: "{latest.name} ends {gap.text}",
    suggestBelow: "{below.count} of {series.count} end below {reference.label}",
    suggestBelowOne:
      "{values.below} of {values.count} values are below {reference.label}",
    suggestLargest:
      "{largest.name} has the highest value: {largest.value} ({largest.at})",
    suggestLargestOne: "The highest value is {largest.value} ({largest.at})",
    suggestContributor:
      "{contributor.name} makes up {contributor.share} % of the total",
    suggestDriver: "{driver.name} moved {driver.top} most, by {driver.effect}",
    // DG-564: the table's words.
    tableTrend: "Trend",
    onTarget: "On target",
    nearTarget: "Close to target",
    offTarget: "Off target",
    ofTarget: "{value} of {target}",
    tableRows: "Table of {count} rows",
    mapRegions: "Map of {count} regions",
    treeItems: "Driver tree of {count} items",
    treeSince: "{change} since {from}",
    treeDriver: "Largest driver: {name}, {effect} on {top} since {from}",
    treePlainItems: "Tree of {count} items",
    flowLinks: "Flow of {count} links between {names} names",
    networkLinks: "Network of {names} names and {count} links",
    mapBorders: "The borders for this map are not available yet.",
    mapBorderSource: "Borders: {source} ({viewpoint} lines)",
    lineFromTo: "from {from} to {to}",
    tableStatus: "Status",
  }),
  de: Object.freeze({
    noData: "Keine Daten",
    percentagePoints: "%-Punkte",
    change: "{name}, Veränderung {span}",
    total: "{name}, Summe {span}",
    peak: "{name}, Höchstwert ({x})",
    peakUntil: "{name}, Höchstwert bis {at} ({x})",
    belowCount: "von {count} unter {line} ({value})",
    referenceLine: "der Referenzlinie",
    noReferenceLine: "Keine Referenzlinie wird gezeigt",
    lowest: "Niedrigster Wert",
    highest: "Höchster Wert",
    average: "Durchschnitt",
    averageLast: "Durchschnitt am letzten Punkt",
    largestGain: "Größter Zuwachs",
    largestGainUntil: "Größter Zuwachs bis {at}",
    noValues: "{name}: keine Werte.",
    fromTo: "von {from} ({start}) bis {to} ({end})",
    endsOn: "endet auf {line} ({value})",
    endsBelow: "endet unter {line} ({value})",
    endsAbove: "endet über {line} ({value})",
    emphasised: "hervorgehoben",
    noteAt: "Notiz bei {x}: {text}",
    onLine: "Auf {line}",
    belowLine: "{distance} unter {line}",
    aboveLine: "{distance} über {line}",
    noValue: "Kein Wert",
    hasNoValue: "{name} kein Wert",
    comparedWith: "{change} gegenüber {name}",
    moreFigures: "{count} weitere in den Daten",
    segment: "{name}: {from} bis {to}",
    markAt: "Bei {value}",
    limitAt: "Grenze bei {value}",
    axisShortened: "Die Achse ist nach {value} verkürzt",
    range: "Bereich",
    rose: "stieg um {size}",
    fell: "fiel um {size}",
    unchanged: "blieb gleich",
    atLine: "auf {line}",
    low: "{name}, Tiefstwert ({x})",
    lowUntil: "{name}, Tiefstwert bis {at} ({x})",
    gap: "{name}, Abstand zu {line} ({value})",
    largestPart: "Größter Anteil",
    suggestPoint:
      "{emphasis.name} sticht heraus: {emphasis.value} ({emphasis.at})",
    suggestPointOne: "{emphasis.at} sticht heraus: {emphasis.value}",
    suggestChange: "{latest.name} {change.text} seit {change.from}",
    suggestGap: "{latest.name} endet {gap.text}",
    suggestBelow:
      "{below.count} von {series.count} enden unter {reference.label}",
    suggestBelowOne:
      "{values.below} von {values.count} Werten liegen unter {reference.label}",
    suggestLargest:
      "{largest.name} hat den höchsten Wert: {largest.value} ({largest.at})",
    suggestLargestOne: "Der höchste Wert ist {largest.value} ({largest.at})",
    suggestContributor:
      "{contributor.name} macht {contributor.share} % der Summe aus",
    suggestDriver:
      "{driver.name} bewegte {driver.top} am stärksten, um {driver.effect}",
    // DG-564: the table's words.
    tableTrend: "Verlauf",
    onTarget: "Im Ziel",
    nearTarget: "Knapp am Ziel",
    offTarget: "Nicht im Ziel",
    ofTarget: "{value} von {target}",
    tableRows: "Tabelle mit {count} Zeilen",
    mapRegions: "Karte mit {count} Regionen",
    treeItems: "Treiberbaum mit {count} Größen",
    treeSince: "{change} seit {from}",
    treeDriver: "Größter Treiber: {name}, {effect} auf {top} seit {from}",
    treePlainItems: "Baum mit {count} Elementen",
    flowLinks: "Fluss aus {count} Verbindungen zwischen {names} Namen",
    networkLinks: "Netz aus {names} Namen und {count} Verbindungen",
    mapBorders: "Die Grenzen für diese Karte sind noch nicht verfügbar.",
    mapBorderSource: "Grenzen: {source} (Linien {viewpoint})",
    lineFromTo: "von {from} bis {to}",
    tableStatus: "Status",
  }),
  fr: Object.freeze({
    noData: "Aucune donnée",
    percentagePoints: "points",
    change: "{name}, variation {span}",
    total: "{name}, total {span}",
    peak: "{name}, maximum ({x})",
    peakUntil: "{name}, maximum jusqu’à {at} ({x})",
    belowCount: "sur {count} sous {line} ({value})",
    referenceLine: "la ligne de référence",
    noReferenceLine: "Aucune ligne de référence n’est affichée",
    lowest: "Minimum",
    highest: "Maximum",
    average: "Moyenne",
    averageLast: "Moyenne au dernier point",
    largestGain: "Plus forte hausse",
    largestGainUntil: "Plus forte hausse jusqu’à {at}",
    noValues: "{name} : aucune valeur.",
    fromTo: "de {from} ({start}) à {to} ({end})",
    endsOn: "finit sur {line} ({value})",
    endsBelow: "finit sous {line} ({value})",
    endsAbove: "finit au-dessus de {line} ({value})",
    emphasised: "mis en avant",
    noteAt: "Note à {x} : {text}",
    onLine: "Sur {line}",
    belowLine: "{distance} sous {line}",
    aboveLine: "{distance} au-dessus de {line}",
    noValue: "Aucune valeur",
    hasNoValue: "{name} aucune valeur",
    comparedWith: "{change} par rapport à {name}",
    moreFigures: "{count} de plus dans les données",
    segment: "{name} : de {from} à {to}",
    markAt: "À {value}",
    limitAt: "Limite à {value}",
    axisShortened: "L’axe est raccourci après {value}",
    range: "Plage",
    rose: "a augmenté de {size}",
    fell: "a baissé de {size}",
    unchanged: "n’a pas changé",
    atLine: "sur {line}",
    low: "{name}, minimum ({x})",
    lowUntil: "{name}, minimum jusqu’à {at} ({x})",
    gap: "{name}, écart avec {line} ({value})",
    largestPart: "Plus grande part",
    suggestPoint:
      "{emphasis.name} se démarque : {emphasis.value} ({emphasis.at})",
    suggestPointOne: "{emphasis.at} se démarque : {emphasis.value}",
    suggestChange: "{latest.name} {change.text} depuis {change.from}",
    suggestGap: "{latest.name} finit {gap.text}",
    suggestBelow:
      "{below.count} sur {series.count} finissent sous {reference.label}",
    suggestBelowOne:
      "{values.below} valeurs sur {values.count} sont sous {reference.label}",
    suggestLargest:
      "{largest.name} a la valeur la plus élevée : {largest.value} ({largest.at})",
    suggestLargestOne:
      "La valeur la plus élevée est {largest.value} ({largest.at})",
    suggestContributor:
      "{contributor.name} représente {contributor.share} % du total",
    suggestDriver:
      "{driver.name} a le plus fait varier {driver.top}, de {driver.effect}",
    // DG-564: the table's words.
    tableTrend: "Tendance",
    onTarget: "Objectif atteint",
    nearTarget: "Proche de l’objectif",
    offTarget: "Objectif manqué",
    ofTarget: "{value} sur {target}",
    tableRows: "Tableau de {count} lignes",
    mapRegions: "Carte de {count} régions",
    treeItems: "Arbre de facteurs de {count} éléments",
    treeSince: "{change} depuis {from}",
    treeDriver: "Principal facteur : {name}, {effect} sur {top} depuis {from}",
    treePlainItems: "Arbre de {count} éléments",
    flowLinks: "Flux de {count} liens entre {names} noms",
    networkLinks: "Réseau de {names} noms et {count} liens",
    mapBorders: "Les frontières de cette carte ne sont pas encore disponibles.",
    mapBorderSource: "Frontières : {source} (tracés {viewpoint})",
    lineFromTo: "de {from} à {to}",
    tableStatus: "Statut",
  }),
  es: Object.freeze({
    noData: "Sin datos",
    percentagePoints: "p. p.",
    change: "{name}, variación {span}",
    total: "{name}, total {span}",
    peak: "{name}, máximo ({x})",
    peakUntil: "{name}, máximo hasta {at} ({x})",
    belowCount: "de {count} por debajo de {line} ({value})",
    referenceLine: "la línea de referencia",
    noReferenceLine: "No se muestra ninguna línea de referencia",
    lowest: "Mínimo",
    highest: "Máximo",
    average: "Media",
    averageLast: "Media en el último punto",
    largestGain: "Mayor aumento",
    largestGainUntil: "Mayor aumento hasta {at}",
    noValues: "{name}: sin valores.",
    fromTo: "de {from} ({start}) a {to} ({end})",
    endsOn: "termina en {line} ({value})",
    endsBelow: "termina por debajo de {line} ({value})",
    endsAbove: "termina por encima de {line} ({value})",
    emphasised: "destacado",
    noteAt: "Nota en {x}: {text}",
    onLine: "En {line}",
    belowLine: "{distance} por debajo de {line}",
    aboveLine: "{distance} por encima de {line}",
    noValue: "Sin valor",
    hasNoValue: "{name} sin valor",
    comparedWith: "{change} frente a {name}",
    moreFigures: "{count} más en los datos",
    segment: "{name}: de {from} a {to}",
    markAt: "En {value}",
    limitAt: "Límite en {value}",
    axisShortened: "El eje está acortado después de {value}",
    range: "Intervalo",
    rose: "subió {size}",
    fell: "bajó {size}",
    unchanged: "no cambió",
    atLine: "en {line}",
    low: "{name}, mínimo ({x})",
    lowUntil: "{name}, mínimo hasta {at} ({x})",
    gap: "{name}, diferencia con {line} ({value})",
    largestPart: "Mayor parte",
    suggestPoint: "{emphasis.name} destaca: {emphasis.value} ({emphasis.at})",
    suggestPointOne: "{emphasis.at} destaca: {emphasis.value}",
    suggestChange: "{latest.name} {change.text} desde {change.from}",
    suggestGap: "{latest.name} termina {gap.text}",
    suggestBelow:
      "{below.count} de {series.count} terminan por debajo de {reference.label}",
    suggestBelowOne:
      "{values.below} de {values.count} valores están por debajo de {reference.label}",
    suggestLargest:
      "{largest.name} tiene el valor más alto: {largest.value} ({largest.at})",
    suggestLargestOne: "El valor más alto es {largest.value} ({largest.at})",
    suggestContributor:
      "{contributor.name} supone el {contributor.share} % del total",
    suggestDriver:
      "{driver.name} movió {driver.top} más que nada, en {driver.effect}",
    // DG-564: the table's words.
    tableTrend: "Tendencia",
    onTarget: "En objetivo",
    nearTarget: "Cerca del objetivo",
    offTarget: "Fuera de objetivo",
    ofTarget: "{value} de {target}",
    tableRows: "Tabla de {count} filas",
    mapRegions: "Mapa de {count} regiones",
    treeItems: "Árbol de factores de {count} elementos",
    treeSince: "{change} desde {from}",
    treeDriver: "Mayor factor: {name}, {effect} en {top} desde {from}",
    treePlainItems: "Árbol de {count} elementos",
    flowLinks: "Flujo de {count} enlaces entre {names} nombres",
    networkLinks: "Red de {names} nombres y {count} enlaces",
    mapBorders: "Los límites de este mapa aún no están disponibles.",
    mapBorderSource: "Límites: {source} (líneas {viewpoint})",
    lineFromTo: "de {from} a {to}",
    tableStatus: "Estado",
  }),
  it: Object.freeze({
    noData: "Nessun dato",
    percentagePoints: "p.p.",
    change: "{name}, variazione {span}",
    total: "{name}, totale {span}",
    peak: "{name}, massimo ({x})",
    peakUntil: "{name}, massimo fino a {at} ({x})",
    belowCount: "su {count} sotto {line} ({value})",
    referenceLine: "la linea di riferimento",
    noReferenceLine: "Nessuna linea di riferimento è mostrata",
    lowest: "Minimo",
    highest: "Massimo",
    average: "Media",
    averageLast: "Media all’ultimo punto",
    largestGain: "Aumento maggiore",
    largestGainUntil: "Aumento maggiore fino a {at}",
    noValues: "{name}: nessun valore.",
    fromTo: "da {from} ({start}) a {to} ({end})",
    endsOn: "termina su {line} ({value})",
    endsBelow: "termina sotto {line} ({value})",
    endsAbove: "termina sopra {line} ({value})",
    emphasised: "in evidenza",
    noteAt: "Nota a {x}: {text}",
    onLine: "Su {line}",
    belowLine: "{distance} sotto {line}",
    aboveLine: "{distance} sopra {line}",
    noValue: "Nessun valore",
    hasNoValue: "{name} nessun valore",
    comparedWith: "{change} rispetto a {name}",
    moreFigures: "altri {count} nei dati",
    segment: "{name}: da {from} a {to}",
    markAt: "A {value}",
    limitAt: "Limite a {value}",
    axisShortened: "L’asse è accorciato dopo {value}",
    range: "Intervallo",
    rose: "aumenta di {size}",
    fell: "cala di {size}",
    unchanged: "non cambia",
    atLine: "su {line}",
    low: "{name}, minimo ({x})",
    lowUntil: "{name}, minimo fino a {at} ({x})",
    gap: "{name}, distanza da {line} ({value})",
    largestPart: "Parte maggiore",
    suggestPoint: "{emphasis.name} spicca: {emphasis.value} ({emphasis.at})",
    suggestPointOne: "{emphasis.at} spicca: {emphasis.value}",
    suggestChange: "{latest.name} {change.text} da {change.from}",
    suggestGap: "{latest.name} chiude {gap.text}",
    suggestBelow:
      "{below.count} su {series.count} chiudono sotto {reference.label}",
    suggestBelowOne:
      "{values.below} valori su {values.count} sono sotto {reference.label}",
    suggestLargest:
      "{largest.name} ha il valore più alto: {largest.value} ({largest.at})",
    suggestLargestOne: "Il valore più alto è {largest.value} ({largest.at})",
    suggestContributor:
      "{contributor.name} rappresenta il {contributor.share} % del totale",
    suggestDriver:
      "{driver.name} ha mosso di più {driver.top}, di {driver.effect}",
    // DG-564: the table's words.
    tableTrend: "Andamento",
    onTarget: "In obiettivo",
    nearTarget: "Vicino all’obiettivo",
    offTarget: "Fuori obiettivo",
    ofTarget: "{value} su {target}",
    tableRows: "Tabella di {count} righe",
    mapRegions: "Mappa di {count} regioni",
    treeItems: "Albero dei fattori di {count} voci",
    treeSince: "{change} da {from}",
    treeDriver: "Fattore principale: {name}, {effect} su {top} da {from}",
    treePlainItems: "Albero di {count} voci",
    flowLinks: "Flusso di {count} collegamenti tra {names} nomi",
    networkLinks: "Rete di {names} nomi e {count} collegamenti",
    mapBorders: "I confini di questa mappa non sono ancora disponibili.",
    mapBorderSource: "Confini: {source} (linee {viewpoint})",
    lineFromTo: "da {from} a {to}",
    tableStatus: "Stato",
  }),
  pt: Object.freeze({
    noData: "Sem dados",
    percentagePoints: "p.p.",
    change: "{name}, variação {span}",
    total: "{name}, total {span}",
    peak: "{name}, máximo ({x})",
    peakUntil: "{name}, máximo até {at} ({x})",
    belowCount: "de {count} abaixo de {line} ({value})",
    referenceLine: "linha de referência",
    noReferenceLine: "Nenhuma linha de referência é mostrada",
    lowest: "Mínimo",
    highest: "Máximo",
    average: "Média",
    averageLast: "Média no último ponto",
    largestGain: "Maior aumento",
    largestGainUntil: "Maior aumento até {at}",
    noValues: "{name}: sem valores.",
    fromTo: "de {from} ({start}) a {to} ({end})",
    endsOn: "termina em {line} ({value})",
    endsBelow: "termina abaixo de {line} ({value})",
    endsAbove: "termina acima de {line} ({value})",
    emphasised: "em destaque",
    noteAt: "Nota em {x}: {text}",
    onLine: "Em {line}",
    belowLine: "{distance} abaixo de {line}",
    aboveLine: "{distance} acima de {line}",
    noValue: "Sem valor",
    hasNoValue: "{name} sem valor",
    comparedWith: "{change} face a {name}",
    moreFigures: "mais {count} nos dados",
    segment: "{name}: de {from} a {to}",
    markAt: "Em {value}",
    limitAt: "Limite em {value}",
    axisShortened: "O eixo está encurtado depois de {value}",
    range: "Intervalo",
    rose: "subiu {size}",
    fell: "desceu {size}",
    unchanged: "não mudou",
    atLine: "em {line}",
    low: "{name}, mínimo ({x})",
    lowUntil: "{name}, mínimo até {at} ({x})",
    gap: "{name}, diferença para {line} ({value})",
    largestPart: "Maior parte",
    suggestPoint:
      "{emphasis.name} destaca-se: {emphasis.value} ({emphasis.at})",
    suggestPointOne: "{emphasis.at} destaca-se: {emphasis.value}",
    suggestChange: "{latest.name} {change.text} desde {change.from}",
    suggestGap: "{latest.name} termina {gap.text}",
    suggestBelow:
      "{below.count} de {series.count} terminam abaixo de {reference.label}",
    suggestBelowOne:
      "{values.below} de {values.count} valores estão abaixo de {reference.label}",
    suggestLargest:
      "{largest.name} tem o valor mais alto: {largest.value} ({largest.at})",
    suggestLargestOne: "O valor mais alto é {largest.value} ({largest.at})",
    suggestContributor:
      "{contributor.name} representa {contributor.share} % do total",
    suggestDriver:
      "{driver.name} moveu {driver.top} mais do que tudo, em {driver.effect}",
    // DG-564: the table's words.
    tableTrend: "Tendência",
    onTarget: "Na meta",
    nearTarget: "Perto da meta",
    offTarget: "Fora da meta",
    ofTarget: "{value} de {target}",
    tableRows: "Tabela de {count} linhas",
    mapRegions: "Mapa de {count} regiões",
    treeItems: "Árvore de fatores de {count} elementos",
    treeSince: "{change} desde {from}",
    treeDriver: "Maior fator: {name}, {effect} em {top} desde {from}",
    treePlainItems: "Árvore de {count} elementos",
    flowLinks: "Fluxo de {count} ligações entre {names} nomes",
    networkLinks: "Rede de {names} nomes e {count} ligações",
    mapBorders: "Os limites deste mapa ainda não estão disponíveis.",
    mapBorderSource: "Limites: {source} (linhas {viewpoint})",
    lineFromTo: "de {from} a {to}",
    tableStatus: "Estado",
  }),
  nl: Object.freeze({
    noData: "Geen gegevens",
    percentagePoints: "procentpunt",
    change: "{name}, verandering {span}",
    total: "{name}, totaal {span}",
    peak: "{name}, hoogste waarde ({x})",
    peakUntil: "{name}, hoogste waarde tot {at} ({x})",
    belowCount: "van {count} onder {line} ({value})",
    referenceLine: "de referentielijn",
    noReferenceLine: "Er is geen referentielijn zichtbaar",
    lowest: "Laagste",
    highest: "Hoogste",
    average: "Gemiddelde",
    averageLast: "Gemiddelde op het laatste punt",
    largestGain: "Grootste stijging",
    largestGainUntil: "Grootste stijging tot {at}",
    noValues: "{name}: geen waarden.",
    fromTo: "van {from} ({start}) tot {to} ({end})",
    endsOn: "eindigt op {line} ({value})",
    endsBelow: "eindigt onder {line} ({value})",
    endsAbove: "eindigt boven {line} ({value})",
    emphasised: "uitgelicht",
    noteAt: "Notitie bij {x}: {text}",
    onLine: "Op {line}",
    belowLine: "{distance} onder {line}",
    aboveLine: "{distance} boven {line}",
    noValue: "Geen waarde",
    hasNoValue: "{name} geen waarde",
    comparedWith: "{change} t.o.v. {name}",
    moreFigures: "nog {count} in de gegevens",
    segment: "{name}: {from} tot {to}",
    markAt: "Bij {value}",
    limitAt: "Grens bij {value}",
    axisShortened: "De as is ingekort na {value}",
    range: "Bereik",
    rose: "steeg met {size}",
    fell: "daalde met {size}",
    unchanged: "bleef gelijk",
    atLine: "op {line}",
    low: "{name}, laagste waarde ({x})",
    lowUntil: "{name}, laagste waarde tot {at} ({x})",
    gap: "{name}, afstand tot {line} ({value})",
    largestPart: "Grootste deel",
    suggestPoint: "{emphasis.name} valt op: {emphasis.value} ({emphasis.at})",
    suggestPointOne: "{emphasis.at} valt op: {emphasis.value}",
    suggestChange: "{latest.name} {change.text} sinds {change.from}",
    suggestGap: "{latest.name} eindigt {gap.text}",
    suggestBelow:
      "{below.count} van {series.count} eindigen onder {reference.label}",
    suggestBelowOne:
      "{values.below} van {values.count} waarden liggen onder {reference.label}",
    suggestLargest:
      "{largest.name} heeft de hoogste waarde: {largest.value} ({largest.at})",
    suggestLargestOne: "De hoogste waarde is {largest.value} ({largest.at})",
    suggestContributor:
      "{contributor.name} is goed voor {contributor.share} % van het totaal",
    suggestDriver:
      "{driver.name} bewoog {driver.top} het meest, met {driver.effect}",
    // DG-564: the table's words.
    tableTrend: "Verloop",
    onTarget: "Op doel",
    nearTarget: "Bijna op doel",
    offTarget: "Niet op doel",
    ofTarget: "{value} van {target}",
    tableRows: "Tabel met {count} rijen",
    mapRegions: "Kaart met {count} regio's",
    treeItems: "Driverboom van {count} onderdelen",
    treeSince: "{change} sinds {from}",
    treeDriver: "Grootste driver: {name}, {effect} op {top} sinds {from}",
    treePlainItems: "Boom van {count} onderdelen",
    flowLinks: "Stroom van {count} verbindingen tussen {names} namen",
    networkLinks: "Netwerk van {names} namen en {count} verbindingen",
    mapBorders: "De grenzen voor deze kaart zijn nog niet beschikbaar.",
    mapBorderSource: "Grenzen: {source} (lijnen {viewpoint})",
    lineFromTo: "van {from} tot {to}",
    tableStatus: "Status",
  }),
});

export const chartWords = (language) => WORDS[language] ?? WORDS.en;

/** A template with its places filled, in one pass: a name that holds braces stays as it is. */
export const sayChart = (template, places) =>
  template.replace(/\{([a-z]+)\}/gi, (whole, name) =>
    Object.hasOwn(places, name) ? String(places[name]) : whole,
  );

export const chartLocale = (language) => LOCALES[language] ?? LOCALES.en;

export const hasWriting = (writing) =>
  Boolean(writing?.format || writing?.language);

/** Making an `Intl` formatter is slow and a chart writes the same few over and over. */
const formatters = new Map();
function formatter(Kind, locale, options) {
  const key = `${Kind.name} ${locale} ${JSON.stringify(options)}`;
  if (!formatters.has(key)) formatters.set(key, new Kind(locale, options));
  return formatters.get(key);
}

export const chartDecimalMark = (language) =>
  formatter(Intl.NumberFormat, chartLocale(language), {})
    .formatToParts(1.5)
    .find((part) => part.type === "decimal").value;

/** The decimals a number is rounded to: the format's own, one in the short form, or the data's. */
export const writtenDecimals = ({ format, decimals }) =>
  format?.decimals ?? (format?.style === "short" ? 1 : decimals);

export function writeChartNumber(size, writing) {
  const decimals = writtenDecimals(writing);
  if (!hasWriting(writing)) return size.toFixed(decimals);
  const style = writing.format?.style ?? "plain";
  return formatter(
    Intl.NumberFormat,
    chartLocale(writing.language),
    style === "short"
      ? { notation: "compact", maximumFractionDigits: decimals }
      : {
          // Spanish, Italian and Portuguese leave four digits together unless told to group.
          useGrouping: style === "grouped" ? "always" : false,
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals,
        },
  ).format(size);
}

const DATE = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;

/**
 * `2026-06` is "Jun 2026", `2026-06-12` "12 Jun 2026". A format writes less of a date than the
 * cell holds, never more: a month in a column written by day stays a month.
 */
export function writeChartDate(text, { format, language } = {}) {
  const match = DATE.exec(text);
  const month = Number(match?.[2]);
  if (!match || !match[2] || month < 1 || month > 12) return text;
  const [, year] = match;
  const style = format?.style ?? "day";
  if (style === "year") return year;
  if (style === "quarter")
    return `${QUARTERS[language] ?? "Q"}${Math.ceil(month / 3)} ${year}`;
  const day = style === "day" && match[3] ? Number(match[3]) : null;
  const months = MONTHS[language ?? "en"];
  if (months)
    return `${day === null ? "" : `${day} `}${months[month - 1]} ${year}`;
  return formatter(Intl.DateTimeFormat, chartLocale(language), {
    ...(day === null ? {} : { day: "numeric" }),
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(text));
}
