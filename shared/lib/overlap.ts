/**
 * 文本「新增内容」高亮（纯函数，无依赖）。
 *
 * 用途：把「对话消息里没在上下文（system / tools / 其他消息）出现过的内容」标出来，
 * 一眼看出这条消息带来了哪些模型此前没见过的新词。
 *
 * 分词策略：英文按字母数字「词」（≥2 字符，忽略大小写），中文按连续汉字跑出「二字词」（bigram）。
 * 两者都不依赖词典，跨中英文都能用。
 */

export interface Token {
  text: string
  start: number
  end: number
}

/** 匹配「英文/数字词」或「连续汉字」，供后续分词。 */
const TOKEN_RE = /[A-Za-z0-9]+|[一-鿿]+/g

/** 常见停用词，避免把「的 / 是 / the / and」这类高频词高亮得到处都是。 */
const STOPWORDS = new Set<string>([
  // 英文
  'the',
  'and',
  'you',
  'are',
  'for',
  'was',
  'were',
  'have',
  'has',
  'had',
  'with',
  'this',
  'that',
  'these',
  'those',
  'from',
  'they',
  'them',
  'will',
  'would',
  'should',
  'could',
  'can',
  'not',
  'but',
  'all',
  'any',
  'our',
  'your',
  'his',
  'her',
  'its',
  'their',
  'been',
  'being',
  'who',
  'what',
  'when',
  'where',
  'which',
  'how',
  'why',
  'then',
  'than',
  'into',
  'over',
  'about',
  'just',
  'very',
  'also',
  'more',
  'most',
  'some',
  'such',
  'only',
  'too',
  'much',
  'many',
  'out',
  'off',
  'up',
  'down',
  'so',
  'if',
  'or',
  'as',
  'at',
  'by',
  'in',
  'on',
  'to',
  'of',
  'an',
  'be',
  'do',
  'did',
  'does',
  'get',
  'got',
  'let',
  'put',
  'say',
  'see',
  'use',
  'via',
  'per',
  'is',
  'it',
  'we',
  'he',
  'she',
  'i',
  'my',
  'me',
  'am',
  // 中文二字词
  '我们',
  '你们',
  '他们',
  '它们',
  '这个',
  '那个',
  '一个',
  '什么',
  '怎么',
  '为什么',
  '可以',
  '已经',
  '因为',
  '所以',
  '但是',
  '就是',
  '还是',
  '没有',
  '不是',
  '知道',
  '现在',
  '如果',
  '或者',
  '以及',
  '并且',
  '自己',
  '一下',
  '一些',
  '这样',
  '那样',
  '时候',
  '东西',
  '问题',
  '需要',
  '应该',
  '可能',
  '不过',
  '然后',
  '只是',
  '一样'
])

function isCjkStart(char: string): boolean {
  return /[一-鿿]/.test(char)
}

/** 把文本切成有偏移量的 token；英文词取小写，中文取二字词。 */
export function tokenize(text: string): Token[] {
  const tokens: Token[] = []
  for (const match of text.matchAll(TOKEN_RE)) {
    const run = match[0]
    const start = match.index ?? 0
    if (isCjkStart(run[0])) {
      for (let i = 0; i + 1 < run.length; i += 1) {
        const bigram = run.slice(i, i + 2)
        if (!STOPWORDS.has(bigram)) {
          tokens.push({ text: bigram, start: start + i, end: start + i + 2 })
        }
      }
    } else {
      const word = run.toLowerCase()
      if (word.length >= 2 && !STOPWORDS.has(word)) {
        tokens.push({ text: word, start, end: start + run.length })
      }
    }
  }
  return tokens
}

/** 统计一组文本里每个 token 出现的次数。 */
export function buildTokenCounts(texts: string[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const text of texts) {
    for (const token of tokenize(text)) {
      counts.set(token.text, (counts.get(token.text) ?? 0) + 1)
    }
  }
  return counts
}

/**
 * 找出 `text` 里「只出现这一次、没在上下文别处出现」的词（即新增内容）。
 * 返回的是词集合（英文小写、中文二字词），供渲染层在 Markdown 文本节点里做高亮匹配。
 */
export function findNovelWords(text: string, counts: Map<string, number>): Set<string> {
  const words = new Set<string>()
  for (const token of tokenize(text)) {
    if ((counts.get(token.text) ?? 0) <= 1) words.add(token.text)
  }
  return words
}
