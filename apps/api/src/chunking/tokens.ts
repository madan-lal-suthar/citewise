import { getEncoding } from 'js-tiktoken';

// cl100k_base is the tokenizer of OpenAI's embedding models; close enough for sizing with other providers too.
const enc = getEncoding('cl100k_base');

export const countTokens = (text: string) => enc.encode(text).length;
