import { writeFileSync } from 'node:fs'
import { jsonSchema } from './v1.ts'

writeFileSync(new URL('./v1.schema.json', import.meta.url), JSON.stringify(jsonSchema, null, 2) + '\n')
