// Chave de conteúdo usada para agrupar versões do mesmo vídeo.
// Normaliza o nome (minúsculo, sem extensão e sem tokens de formato/resolução com qualquer
// separador: espaço, hífen, underscore ou ponto) e junta a duração arredondada.
// Ignora o md5 de propósito, para tratar como versões o mesmo vídeo em proporções diferentes.

const FORMAT_TOKENS = [
  'triple ultrawide',
  'super ultrawide',
  'triplewide',
  'superwide',
  'ultrawide',
  '2160p',
  '1440p',
  '1080p',
  '720p',
  '4k',
  'uhd',
  'fhd',
  'qhd',
];

const EXTENSIONS = ['.mp4', '.mov', '.mkv', '.webm', '.m4v'];

/**
 * Expressão SQL da chave de conteúdo.
 * `alias` é o prefixo da tabela na consulta (ex.: 'v'); vazio para uso em índice.
 */
export function contentKeySql(alias = ''): string {
  const col = (name: string) => (alias ? `${alias}.${name}` : name);

  let expr = `LOWER(COALESCE(${col('name')}, ''))`;
  for (const ext of EXTENSIONS) {
    expr = `REPLACE(${expr}, '${ext}', '')`;
  }
  for (const tok of FORMAT_TOKENS) {
    for (const sep of [' ', '-', '_', '.']) {
      expr = `REPLACE(${expr}, '${sep}${tok}', '')`;
      expr = `REPLACE(${expr}, '${tok}${sep}', '')`;
    }
  }
  expr = `TRIM(REPLACE(REPLACE(REPLACE(${expr}, '--', '-'), '__', '_'), '  ', ' '))`;

  return `(${expr} || '|' || CAST(CAST(ROUND(COALESCE(${col('duration_seconds')}, 0)) AS INTEGER) AS TEXT))`;
}
