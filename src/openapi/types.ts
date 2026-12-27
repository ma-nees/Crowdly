export type OpenApiHttpMethod =
  'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS' | 'TRACE';

export interface OpenApiParameter {
  name: string;
  in: 'path' | 'query' | 'header' | 'cookie';
  required: boolean;
  description?: string;
}

export interface OpenApiRequestBody {
  required: boolean;
  contentTypes: string[];
  description?: string;
}

export interface OpenApiEndpoint {
  method: OpenApiHttpMethod;
  path: string;
  operationId?: string;
  summary?: string;
  description?: string;
  tags: string[];
  parameters: OpenApiParameter[];
  requestBody?: OpenApiRequestBody;
  responses: string[];
  security: string[];
}

export interface OpenApiInspectionResult {
  title: string;
  version: string;
  openApiVersion: string;
  totalEndpoints: number;
  methodBreakdown: Partial<Record<OpenApiHttpMethod, number>>;
  endpoints: OpenApiEndpoint[];
  warnings: string[];
  unsupportedFeatures: string[];
}
