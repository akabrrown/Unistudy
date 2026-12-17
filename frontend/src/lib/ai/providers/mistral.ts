import { Mistral } from '@mistralai/mistralai'

export function getMistralClient() {
  const apiKey = process.env.MISTRAL_API_KEY
  if (!apiKey) throw new Error('MISTRAL_API_KEY is not set')
  return new Mistral({ apiKey })
}

export async function mistralFallbackText(prompt: string): Promise<string> {
  const client = getMistralClient()

  const chatResponse = await client.chat.complete({
    model: 'mistral-small-latest',
    messages: [{ role: 'user', content: prompt }],
  })

  const content = chatResponse.choices?.[0]?.message?.content
  return typeof content === 'string' ? content : ''
}
