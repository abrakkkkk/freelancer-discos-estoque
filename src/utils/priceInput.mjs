// Preço do estoque: sempre inteiro em reais (sem centavos).
// Aceita formatos colados/digitados comuns e recusa centavos reais em vez de arredondar.

const THOUSANDS_DOT = /^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/; // 1.200 | 1.200,00
const THOUSANDS_COMMA = /^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/; // 1,200 | 1,200.00
const PLAIN = /^\d+(?:[.,]\d{1,2})?$/; // 50 | 50,00 | 50.0

const MAX_PRECO = 99_999;

/**
 * Lê um preço inteiro em reais.
 * @returns {{ preco: number|null, erro: null|'centavos'|'invalido'|'fora_do_limite' }}
 *  preco null + erro null = campo vazio.
 */
export function lerPrecoInteiro(valor) {
  if (typeof valor === 'number') {
    if (!Number.isFinite(valor) || valor < 0) return { preco: null, erro: 'invalido' };
    if (!Number.isInteger(valor)) return { preco: null, erro: 'centavos' };
    if (valor > MAX_PRECO) return { preco: null, erro: 'fora_do_limite' };
    return { preco: valor, erro: null };
  }

  const texto = String(valor ?? '')
    .replace(/r\$/gi, '')
    .replace(/\s+/g, '')
    .trim();
  if (!texto) return { preco: null, erro: null };

  let inteiro;
  let centavos = '';

  if (THOUSANDS_DOT.test(texto)) {
    const [parteInteira, parteCentavos = ''] = texto.split(',');
    inteiro = parteInteira.replace(/\./g, '');
    centavos = parteCentavos;
  } else if (THOUSANDS_COMMA.test(texto)) {
    const [parteInteira, parteCentavos = ''] = texto.split('.');
    inteiro = parteInteira.replace(/,/g, '');
    centavos = parteCentavos;
  } else if (PLAIN.test(texto)) {
    const [parteInteira, parteCentavos = ''] = texto.split(/[.,]/);
    inteiro = parteInteira;
    centavos = parteCentavos;
  } else {
    return { preco: null, erro: 'invalido' };
  }

  if (centavos && /[1-9]/.test(centavos)) return { preco: null, erro: 'centavos' };

  const preco = Number(inteiro);
  if (!Number.isSafeInteger(preco)) return { preco: null, erro: 'invalido' };
  if (preco > MAX_PRECO) return { preco: null, erro: 'fora_do_limite' };
  return { preco, erro: null };
}

/** Atalho: número inteiro ou null (vazio/inválido). */
export function parsePrecoInteiro(valor) {
  return lerPrecoInteiro(valor).preco;
}

/** 1200 -> "1.200" */
export function formatarPrecoInteiro(numero) {
  if (numero === null || numero === undefined || numero === '') return '';
  const n = Number(numero);
  if (!Number.isFinite(n)) return '';
  return Math.trunc(n).toString().replace(/(\d)(?=(\d{3})+(?!\d))/g, '$1.');
}

/**
 * Máscara para digitação: formata milhar enquanto só há dígitos (ou pontos de milhar já formatados).
 * Se houver vírgula ou ponto decimal, mantém o texto como digitado para normalizar no blur/salvar
 * (evita transformar "50,00" em "5.000" durante a digitação).
 */
export function mascararPrecoDigitado(texto) {
  const bruto = String(texto ?? '').replace(/[^\d.,]/g, '');
  if (!bruto) return '';
  const soMilhar = !bruto.includes(',') && bruto.split('.').slice(1).every((grupo) => grupo.length >= 3);
  if (soMilhar) {
    const digitos = bruto.replace(/\./g, '').replace(/^0+(?=\d)/, '');
    return formatarPrecoInteiro(digitos);
  }
  return bruto;
}

/** Normaliza no blur. Mantém o texto se inválido para o usuário corrigir. */
export function normalizarPrecoNoBlur(texto) {
  const { preco, erro } = lerPrecoInteiro(texto);
  if (erro) return { texto: String(texto ?? ''), erro };
  return { texto: preco === null ? '' : formatarPrecoInteiro(preco), erro: null };
}

export function mensagemErroPreco(erro) {
  if (erro === 'centavos') return 'O preço deve ser em reais inteiros (sem centavos). Ex.: 50 ou 120.';
  if (erro === 'fora_do_limite') return 'Preço acima do limite permitido.';
  if (erro === 'invalido') return 'Preço inválido. Use apenas números, ex.: 50 ou 1.200.';
  return '';
}
