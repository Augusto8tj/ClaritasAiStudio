// /src/lib/genkit.ts
// Adaptador leve e 100% tipado sobre o SDK oficial @google/genai (Interactions API),
// substituindo o runtime legado do Genkit (~600 pacotes OpenTelemetry/gRPC) sem alterar
// os contratos dos fluxos em src/ai/*.

import { z } from 'zod';
import { getGeminiClient } from '@/lib/geminiServerClient';

const flash = 'gemini-helium';
const flashLite = 'gemini-3.5-flash-lite';
const pro = 'gemini-4-neon';

export interface AiExecutionOptions {
  context?: Record<string, unknown>;
}

export interface DefinedTool<
  TIn extends z.ZodTypeAny = z.ZodTypeAny,
  TOut extends z.ZodTypeAny = z.ZodTypeAny,
> {
  (input: z.infer<TIn>, options?: AiExecutionOptions): Promise<z.infer<TOut>>;
  toolName: string;
  description: string;
  inputSchema: TIn;
  outputSchema?: TOut;
  run: (input: z.infer<TIn>, options?: AiExecutionOptions) => Promise<z.infer<TOut>>;
}

interface DefineToolConfig<TIn extends z.ZodTypeAny, TOut extends z.ZodTypeAny> {
  name: string;
  description: string;
  inputSchema: TIn;
  outputSchema?: TOut;
}

interface DefineFlowConfig<TIn extends z.ZodTypeAny, TOut extends z.ZodTypeAny> {
  name: string;
  inputSchema: TIn;
  outputSchema: TOut;
}

interface DefinePromptConfig<
  TIn extends z.ZodTypeAny = z.ZodTypeAny,
  TOut extends z.ZodTypeAny = z.ZodTypeAny,
> {
  name: string;
  model?: string;
  input?: { schema: TIn };
  output?: { schema: TOut };
  system?: string;
  prompt?: string;
  tools?: Array<DefinedTool<any, any>>;
}

interface GenerateOptions {
  model?: string;
  prompt: string;
  system?: string;
}

interface GenerateResult {
  text: string;
  media?: {
    url: string;
    contentType?: string;
  };
}

function formatTemplateValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function renderTemplate(template: string, data: Record<string, unknown>): string {
  if (!template) return '';

  // Render {{#each key}}...{{/each}} blocks first
  let rendered = template.replace(
    /\{\{#each\s+([\w.]+)\}\}([\s\S]*?)\{\{\/each\}\}/g,
    (_match, key: string, inner: string) => {
      const list = data[key];
      if (!Array.isArray(list) || list.length === 0) return '';
      return list
        .map((item) => {
          if (item && typeof item === 'object') {
            const record = item as Record<string, unknown>;
            return inner.replace(/\{\{\{?([\w.]+)\}?\}\}/g, (_m, k: string) =>
              formatTemplateValue(record[k])
            );
          }
          return inner.replace(/\{\{\{?this\}?\}\}/g, formatTemplateValue(item));
        })
        .join('\n');
    }
  );

  // Render {{{key}}} and {{key}}
  rendered = rendered.replace(/\{\{\{([\w.]+)\}\}\}/g, (_m, key: string) =>
    formatTemplateValue(data[key])
  );
  rendered = rendered.replace(/\{\{([\w.]+)\}\}/g, (_m, key: string) =>
    formatTemplateValue(data[key])
  );

  return rendered.trim();
}

function zodToJsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  if (!schema || !schema._def) {
    return { type: 'object', properties: {} };
  }

  const def = schema._def as Record<string, unknown> & { typeName?: string };
  const description = typeof schema.description === 'string' ? schema.description : undefined;
  const withDesc = (node: Record<string, unknown>) =>
    description ? { ...node, description } : node;

  switch (def.typeName) {
    case 'ZodOptional':
    case 'ZodDefault':
    case 'ZodNullable':
      return zodToJsonSchema(def.innerType as z.ZodTypeAny);
    case 'ZodEffects':
      return zodToJsonSchema(def.schema as z.ZodTypeAny);
    case 'ZodString':
      return withDesc({ type: 'string' });
    case 'ZodNumber':
      return withDesc({ type: 'number' });
    case 'ZodBoolean':
      return withDesc({ type: 'boolean' });
    case 'ZodEnum':
      return withDesc({ type: 'string', enum: def.values as string[] });
    case 'ZodLiteral':
      return withDesc({ type: typeof def.value, enum: [def.value] });
    case 'ZodArray':
      return withDesc({
        type: 'array',
        items: zodToJsonSchema(def.type as z.ZodTypeAny),
      });
    case 'ZodObject': {
      const shapeFn = def.shape as (() => Record<string, z.ZodTypeAny>) | undefined;
      const shape = typeof shapeFn === 'function' ? shapeFn() : {};
      const properties: Record<string, unknown> = {};
      const required: string[] = [];

      for (const [key, fieldSchema] of Object.entries(shape)) {
        properties[key] = zodToJsonSchema(fieldSchema);
        const fieldType = (fieldSchema._def as { typeName?: string } | undefined)?.typeName;
        if (fieldType !== 'ZodOptional' && fieldType !== 'ZodDefault') {
          required.push(key);
        }
      }

      const obj: Record<string, unknown> = {
        type: 'object',
        properties,
      };
      if (required.length > 0) {
        obj.required = required;
      }
      return withDesc(obj);
    }
    case 'ZodRecord':
      return withDesc({
        type: 'object',
        additionalProperties: def.valueType
          ? zodToJsonSchema(def.valueType as z.ZodTypeAny)
          : { type: 'string' },
      });
    default:
      return withDesc({ type: 'string' });
  }
}

function resolveModel(requested?: string): string {
  if (!requested) return flash;
  const lower = requested.toLowerCase();
  if (lower.includes('imagen') || lower.includes('image')) {
    return 'gemini-3.1-flash-lite-image';
  }
  if (lower.includes('flash-lite') || lower.includes('lite')) {
    return flashLite;
  }
  if (lower.includes('pro') || lower.includes('neon')) {
    return pro;
  }
  if (requested.startsWith('googleai/')) {
    return flash;
  }
  return requested;
}

function parseJsonResponse<T>(rawText: string, outputSchema?: z.ZodTypeAny): T | null {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (!outputSchema) {
    return cleaned as unknown as T;
  }

  // Try direct JSON parse first
  try {
    const parsed = JSON.parse(cleaned);
    return outputSchema.parse(parsed) as T;
  } catch {
    // Try extracting the outermost JSON object/array
    const jsonMatch = cleaned.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[0]);
        return outputSchema.parse(parsed) as T;
      } catch {
        // Fall through to single-string-property coercion
      }
    }
  }

  // If schema is a 1-key ZodObject with a string field (e.g. { response }, { analysis }, { strategyDescription }),
  // wrap the raw text safely so prose responses still satisfy the contract.
  const def = outputSchema._def as { typeName?: string; shape?: () => Record<string, z.ZodTypeAny> };
  if (def.typeName === 'ZodObject' && typeof def.shape === 'function') {
    const entries = Object.entries(def.shape());
    if (entries.length === 1) {
      const [onlyKey, onlyField] = entries[0];
      const fieldType = (onlyField._def as { typeName?: string } | undefined)?.typeName;
      if (fieldType === 'ZodString' && cleaned.length > 0) {
        return outputSchema.parse({ [onlyKey]: cleaned }) as T;
      }
    }
  }

  return null;
}

function getSingleStringObjectKey(schema?: z.ZodTypeAny): string | null {
  if (!schema) return null;
  const def = schema._def as { typeName?: string; shape?: () => Record<string, z.ZodTypeAny> };
  if (def.typeName === 'ZodObject' && typeof def.shape === 'function') {
    const entries = Object.entries(def.shape());
    if (entries.length === 1) {
      const [key, field] = entries[0];
      const fieldType = (field._def as { typeName?: string } | undefined)?.typeName;
      if (fieldType === 'ZodString') return key;
    }
  }
  return null;
}

export const ai = {
  defineTool<TIn extends z.ZodTypeAny, TOut extends z.ZodTypeAny>(
    config: DefineToolConfig<TIn, TOut>,
    handler: (input: z.infer<TIn>, options?: AiExecutionOptions) => Promise<z.infer<TOut>>
  ): DefinedTool<TIn, TOut> {
    const fn = (async (input: z.infer<TIn>, options?: AiExecutionOptions) => {
      const parsed = config.inputSchema.parse(input ?? {});
      return handler(parsed, options);
    }) as DefinedTool<TIn, TOut>;

    fn.toolName = config.name;
    fn.description = config.description;
    fn.inputSchema = config.inputSchema;
    fn.outputSchema = config.outputSchema;
    fn.run = fn;
    return fn;
  },

  defineFlow<TIn extends z.ZodTypeAny, TOut extends z.ZodTypeAny>(
    config: DefineFlowConfig<TIn, TOut>,
    handler: (input: z.infer<TIn>) => Promise<z.infer<TOut>>
  ): (input: z.infer<TIn>) => Promise<z.infer<TOut>> {
    return async (input: z.infer<TIn>): Promise<z.infer<TOut>> => {
      const parsed = config.inputSchema.parse(input);
      return handler(parsed);
    };
  },

  definePrompt<TIn extends z.ZodTypeAny = z.ZodTypeAny, TOut extends z.ZodTypeAny = z.ZodTypeAny>(
    config: DefinePromptConfig<TIn, TOut>
  ) {
    return async (
      input: z.infer<TIn>,
      options?: AiExecutionOptions
    ): Promise<{ output: z.infer<TOut> | null; text: string }> => {
      const client = getGeminiClient();
      if (!client) {
        throw new Error('GEMINI_API_KEY não configurada no servidor.');
      }

      const data = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
      const systemInstruction = config.system ? renderTemplate(config.system, data) : undefined;
      const userPrompt = config.prompt
        ? renderTemplate(config.prompt, data)
        : systemInstruction
          ? 'Execute a análise solicitada nas instruções de sistema e retorne o resultado completo.'
          : JSON.stringify(data);

      const model = resolveModel(config.model);
      const outputSchema = config.output?.schema;
      const singleStringKey = getSingleStringObjectKey(outputSchema);
      const hasTools = Array.isArray(config.tools) && config.tools.length > 0;

      // Build function tool declarations if tools were attached
      const declaredTools = hasTools
        ? config.tools!.map((tool) => {
            const jsonParams = zodToJsonSchema(tool.inputSchema);
            const props = (jsonParams.properties as Record<string, unknown> | undefined) ?? {};
            return {
              type: 'function' as const,
              name: tool.toolName,
              description: tool.description,
              parameters:
                Object.keys(props).length > 0
                  ? jsonParams
                  : {
                      type: 'object',
                      properties: {
                        _unused: {
                          type: 'string',
                          description: 'Campo opcional sem efeito.',
                        },
                      },
                    },
            };
          })
        : undefined;

      // Use structured JSON response_format when we expect a multi-field object (without tool calling)
      let responseFormat:
        | { type: 'text'; mime_type: 'application/json'; schema?: Record<string, unknown> }
        | undefined;
      if (outputSchema && !singleStringKey && !hasTools) {
        const schemaObj = zodToJsonSchema(outputSchema);
        const props = (schemaObj.properties as Record<string, unknown> | undefined) ?? {};
        responseFormat = {
          type: 'text',
          mime_type: 'application/json',
          ...(schemaObj.type === 'object' && Object.keys(props).length > 0
            ? { schema: schemaObj }
            : {}),
        };
      }

      // Stateless interaction turn loop (supports up to 3 tool-call rounds)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let conversationInput: any = userPrompt;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let interaction: any = null;

      for (let round = 0; round < 3; round++) {
        interaction = await client.interactions.create({
          model,
          input: conversationInput,
          ...(systemInstruction ? { system_instruction: systemInstruction } : {}),
          ...(declaredTools ? { tools: declaredTools } : {}),
          ...(responseFormat ? { response_format: responseFormat } : {}),
          store: false,
        } as Parameters<typeof client.interactions.create>[0]);

        const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];
        const functionCalls = steps.filter(
          (step: { type?: string }) => step?.type === 'function_call'
        );

        if (!hasTools || functionCalls.length === 0) {
          break;
        }

        const toolResults = [];
        for (const call of functionCalls) {
          const toolName = String(call.name || '');
          const matchedTool = config.tools?.find((t) => t.toolName === toolName);
          let resultPayload: unknown;
          if (!matchedTool) {
            resultPayload = { error: `Ferramenta desconhecida: ${toolName}` };
          } else {
            try {
              resultPayload = await matchedTool.run(call.arguments ?? {}, options);
            } catch (err) {
              resultPayload = {
                error: err instanceof Error ? err.message : 'Erro ao executar ferramenta.',
              };
            }
          }
          toolResults.push({
            type: 'function_result',
            call_id: call.id,
            name: toolName,
            result:
              typeof resultPayload === 'string'
                ? resultPayload
                : JSON.stringify(resultPayload),
          });
        }

        const priorInputSteps =
          typeof conversationInput === 'string'
            ? [{ type: 'user_input', content: [{ type: 'text', text: conversationInput }] }]
            : conversationInput;

        conversationInput = [...priorInputSteps, ...steps, ...toolResults];
      }

      const rawText = (interaction?.output_text ?? '').trim();
      const parsedOutput = parseJsonResponse<z.infer<TOut>>(rawText, outputSchema);

      return {
        output: parsedOutput,
        text: rawText,
      };
    };
  },

  async generate(options: GenerateOptions): Promise<GenerateResult> {
    const client = getGeminiClient();
    if (!client) {
      throw new Error('GEMINI_API_KEY não configurada no servidor.');
    }

    const model = resolveModel(options.model);
    const isImage = model.includes('image');

    if (isImage) {
      const interaction = (await client.interactions.create({
        model,
        input: options.prompt,
        response_format: {
          type: 'image',
          aspect_ratio: '1:1',
        },
        store: false,
      } as Parameters<typeof client.interactions.create>[0])) as {
        output_image?: { data?: string; mime_type?: string };
        output_text?: string;
      };

      const img = interaction.output_image;
      if (img?.data) {
        const mimeType = img.mime_type || 'image/png';
        return {
          text: interaction.output_text ?? '',
          media: {
            url: `data:${mimeType};base64,${img.data}`,
            contentType: mimeType,
          },
        };
      }
      return { text: interaction.output_text ?? '' };
    }

    const interaction = (await client.interactions.create({
      model,
      input: options.prompt,
      ...(options.system ? { system_instruction: options.system } : {}),
      store: false,
    } as Parameters<typeof client.interactions.create>[0])) as {
      output_text?: string;
    };

    return {
      text: interaction.output_text ?? '',
    };
  },
};

export { flash, flashLite, pro };
