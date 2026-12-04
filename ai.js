// Appels à l'API Claude depuis le navigateur : langage clair, estimation des coûts, conséquences.
// Même requête que l'appli PC (SDK @anthropic-ai/sdk 1.3.0, messages bêta).
(() => {

const SYSTEM = `Tu aides l'Amicale des locataires d'une résidence HLM à rédiger sa gazette.
La gazette recense les problèmes constatés dans la résidence (parties communes, logements, extérieurs, parking)
et elle est transmise au bailleur social pour obtenir les réparations.

Règles de rédaction :
- Français simple et clair, compréhensible par tous les locataires comme par le bailleur. Phrases courtes, pas de jargon.
- Ton factuel, neutre et courtois. Pas d'exagération, pas d'accusation, pas de point d'exclamation.
- N'invente aucun fait : appuie-toi seulement sur les informations et photos fournies. Si une information manque, ne la suppose pas.
- Les montants sont des ordres de grandeur en euros TTC, prix pratiqués en France (Île-de-France) aujourd'hui, écrits sous la forme « 300 à 600 € ».`;

const SCHEMAS = {
  clarify: {
    type: 'object',
    properties: {
      titre: { type: 'string', description: "Titre court et clair du problème (6 à 12 mots), sans la date, sans « Constatation du »." },
      description: { type: 'string', description: "Description factuelle en langage clair : où, quoi, depuis quand, ce que montrent les photos. 1 à 3 paragraphes séparés par une ligne vide, 60 à 160 mots au total." },
    },
    required: ['titre', 'description'],
    additionalProperties: false,
  },
  costs: {
    type: 'object',
    properties: {
      lignes: {
        type: 'array',
        description: "2 ou 3 lignes. La première : réparation rapide. La deuxième : coût si la réparation est reportée d'environ 6 mois. Une troisième seulement si utile (ex. coût si sinistre).",
        items: {
          type: 'object',
          properties: {
            libelle: { type: 'string', description: 'Ex. « Réparation rapide » ou « Si la réparation attend 6 mois »' },
            montant: { type: 'string', description: 'Fourchette, ex. « 300 à 600 € »' },
            detail: { type: 'string', description: 'Ce que comprend le montant ou pourquoi il augmente, en une ou deux phrases.' },
          },
          required: ['libelle', 'montant', 'detail'],
          additionalProperties: false,
        },
      },
    },
    required: ['lignes'],
    additionalProperties: false,
  },
  consequences: {
    type: 'object',
    properties: {
      consequences: {
        type: 'array',
        description: "2 ou 3 lignes au maximum, une seule phrase chacune. Retiens seulement ce qui pèse vraiment. La dernière ligne est toujours « Responsabilité du bailleur ».",
        items: {
          type: 'object',
          properties: {
            cible: { type: 'string', enum: ['Santé', 'Sécurité', 'Logement et bâtiment', 'Véhicules', 'Responsabilité du bailleur'] },
            phrase: { type: 'string', description: 'Une seule phrase concrète et courte (25 mots au plus), sans point d’exclamation.' },
          },
          required: ['cible', 'phrase'],
          additionalProperties: false,
        },
      },
    },
    required: ['consequences'],
    additionalProperties: false,
  },
  rewrite: {
    type: 'object',
    properties: { texte: { type: 'string', description: 'Le texte réécrit. Garde les listes à puces sous forme de lignes commençant par « • ». Mets les mots importants en gras avec **...**.' } },
    required: ['texte'],
    additionalProperties: false,
  },
};

function describeProblem(p) {
  const lines = [];
  if (p.titre) lines.push(`Titre actuel : ${p.titre}`);
  if (p.date) lines.push(`Date du constat : ${p.date}`);
  if (p.adresse) lines.push(`Résidence : ${p.adresse}`);
  if (p.notes) lines.push(`Notes brutes des locataires :\n${p.notes}`);
  if (p.description) lines.push(`Description actuelle :\n${p.description}`);
  return lines.join('\n\n');
}

function prompt(task, p) {
  const base = describeProblem(p);
  switch (task) {
    case 'clarify':
      return `${base}\n\nRéécris ce constat en langage clair : un titre court et une description factuelle. ` +
        `Conserve tous les faits utiles (adresse, étage, numéros, dates, démarches déjà faites).` +
        (p.images.length ? ' Les photos du problème sont jointes.' : '');
    case 'costs':
      return `${base}\n\nEstime le coût de la réparation de ce problème : d'abord une réparation rapide, ` +
        `puis le coût probable si la réparation est reportée d'environ 6 mois (aggravation).`;
    case 'consequences':
      return `${base}\n\nIndique ce qui se passera si rien n'est réparé, pour convaincre le bailleur d'agir. ` +
        `2 ou 3 lignes au maximum, une phrase par ligne, dans cet ordre : d'abord la santé ou la sécurité des occupants si elles sont concernées, ` +
        `puis le logement et le bâtiment (ou les véhicules), et toujours en dernier la responsabilité du bailleur. ` +
        `Pour cette dernière ligne : rappelle que l'entretien et la salubrité des lieux incombent au bailleur, ` +
        `et mentionne les signalements déjà faits seulement s'ils figurent dans les informations fournies. ` +
        `Pas d'hypothèse lointaine (assurances, procès), pas de niveau de gravité, pas d'accusation.`;
    case 'rewrite':
      return `Voici un passage de la partie « ${p.zone} » de la gazette :\n\n${p.texte}\n\n` +
        `Contexte du problème :\n${base}\n\nRéécris ce passage en langage clair, sans changer les faits ni les montants.`;
    default:
      throw new Error('Tâche IA inconnue : ' + task);
  }
}

const API_URL = 'https://api.anthropic.com/v1/messages?beta=true';

async function run(task, payload, { apiKey, model }) {
  const content = [];
  for (const data of payload.images || []) {
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } });
  }
  content.push({ type: 'text', text: prompt(task, payload) });

  let res;
  try {
    res = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2026-10-21',
        'anthropic-beta': 'server-side-fallback-2026-07-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: model || 'claude-opus-5-5',
        max_tokens: 16000,
        system: SYSTEM,
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMAS[task] } },
        fallbacks: 'default',
        messages: [{ role: 'user', content }],
      }),
    });
  } catch {
    throw new Error("Impossible de joindre l'IA. Vérifiez la connexion Internet.");
  }
  if (!res.ok) {
    let msg = res.statusText;
    try { msg = (await res.json()).error?.message || msg; } catch { /* réponse non JSON */ }
    if (res.status === 401) throw new Error('La clé API est refusée. Vérifiez-la dans les Réglages.');
    if (res.status === 429) throw new Error("Trop de demandes envoyées à l'IA. Réessayez dans une minute.");
    throw new Error(`Erreur de l'IA (${res.status}) : ${msg}`);
  }
  const response = await res.json();
  if (response.stop_reason === 'refusal') throw new Error("L'IA a refusé de traiter cette demande.");
  if (response.stop_reason === 'max_tokens') throw new Error("La réponse de l'IA a été coupée. Réessayez.");
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("La réponse de l'IA n'a pas pu être lue. Réessayez.");
  }
}

window.GazetteAI = { run, SCHEMAS, prompt };
})();
