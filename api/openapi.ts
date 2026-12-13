const json = (schema: object) => ({ 'application/json': { schema } });
const field = (type = 'string') => ({ type });
const object = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required });
const ref = (name: string) => ({ $ref: '#/components/schemas/' + name });
const parameter = (name: string, where: 'path' | 'query' = 'query', schema: object = field()) =>
  ({ name, in: where, required: where === 'path', schema });
const ids = [parameter('id', 'path')];
const pagination = [parameter('page', 'query', field('integer')), parameter('limit', 'query', field('integer')), parameter('q')];
const input = (schema: object) => ({ required: true, content: json(schema) });
const api = (summary: string, options: { status?: number; body?: object; output?: object; parameters?: object[]; public?: boolean; multipart?: boolean } = {}) => ({
  summary,
  ...(options.public ? { security: [] } : {}),
  ...(options.parameters ? { parameters: options.parameters } : {}),
  ...(options.body ? { requestBody: input(options.body) } : {}),
  ...(options.multipart ? { requestBody: { required: true, content: { 'multipart/form-data': { schema: object({ file: { type: 'string', format: 'binary' } }, ['file']) } } } } : {}),
  responses: {
    [options.status ?? 200]: { description: 'Success', ...(options.output ? { content: json(options.output) } : {}) },
    default: { description: 'Request failed', content: json(ref('Error')) },
  },
});
const articleFields = { title: field(), category: field(), body: field(), published: field('boolean') };
const userFields = { name: field(), email: field(), role: field(), password: field() };
const ticketFields = { title: field(), description: field(), category: field(), priority: { enum: ['critical', 'high', 'medium', 'low'] } };
const settings = object({ workspace: field(), slaMinutes: object({ critical: field('integer'), high: field('integer'), medium: field('integer'), low: field('integer') }, ['critical', 'high', 'medium', 'low']) }, ['workspace', 'slaMinutes']);

export const spec = {
  openapi: '3.1.0',
  info: { title: 'ResolveDesk Service Desk API', version: '0.1.0', description: 'Log in to establish a session. Employee access is limited to their tickets and published articles. Ticket assignment, internal notes and article management require staff access. User management, settings changes and audit logs require administrator access.' },
  servers: [{ url: '/api' }],
  security: [{ session: [] }],
  components: {
    securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: 'rd_session' } },
    schemas: {
      Error: object({ error: field() }, ['error']),
      User: object({ id: field(), name: field(), email: field(), role: { enum: ['admin', 'engineer', 'employee'] }, readOnly: field('boolean') }),
      Ticket: object({ id: field('integer'), ...ticketFields, status: field(), requesterId: field(), assigneeId: { type: ['string', 'null'] }, dueAt: field(), resolvedAt: { type: ['string', 'null'] }, createdAt: field(), updatedAt: field() }),
      Page: object({ items: { type: 'array', items: { type: 'object' } }, total: field('integer'), page: field('integer'), limit: field('integer') }),
      Article: object({ id: field(), ...articleFields, authorId: field(), updatedAt: field() }),
    },
  },
  paths: {
    '/health': { get: api('Check API liveness', { public: true, output: object({ status: field() }) }) },
    '/auth/login': { post: api('Create a cookie session', { public: true, body: object({ email: field(), password: field() }, ['email', 'password']), output: ref('User') }) },
    '/auth/options': { get: api('Get available sign-in options', { public: true, output: object({ publicDemo: field('boolean') }) }) },
    '/auth/demo': { post: api('Start a read-only session when the public demo is enabled', { public: true, body: object({}), output: ref('User') }) },
    '/auth/realtime': { get: api('Get a short-lived Socket.IO handshake token', { output: object({ token: field() }) }) },
    '/auth/logout': { post: api('Revoke the active session', { public: true, status: 204 }) },
    '/auth/me': { get: api('Get the active user', { output: ref('User') }) },
    '/tickets': {
      get: api('List tickets visible to the active user', { parameters: [...pagination, ...['status', 'priority', 'category', 'assignment', 'overdue', 'sort'].map(name => parameter(name))], output: ref('Page') }),
      post: api('Request support', { status: 201, body: object(ticketFields, ['title', 'description', 'category']), output: ref('Ticket') }),
    },
    '/tickets/{id}': {
      get: api('Get a ticket, its conversation, files and activity', { parameters: ids, output: ref('Ticket') }),
      patch: api('Update a ticket (staff)', { parameters: ids, body: object({ ...ticketFields, status: field(), assigneeId: { type: ['string', 'null'] }, resolution: field() }), output: ref('Ticket') }),
    },
    '/tickets/{id}/comments': { post: api('Add a reply or internal note', { status: 201, parameters: ids, body: object({ body: field(), internal: field('boolean') }, ['body']) }) },
    '/tickets/{id}/attachments': { post: api('Attach a file (5 MiB maximum)', { status: 201, parameters: ids, multipart: true }) },
    '/tickets/{id}/attachments/{attachmentId}': { get: api('Download an authorised attachment', { parameters: [...ids, parameter('attachmentId', 'path')] }) },
    '/analytics': { get: api('Get queue totals, daily volume and resolution metrics', { parameters: [parameter('days', 'query', { enum: [7, 14, 30, 90] })] }) },
    '/notifications': { get: api('List the active user’s recent notifications') },
    '/notifications/read': { patch: api('Mark one or all older notifications as read', { status: 204, body: object({ id: field() }) }) },
    '/articles': {
      get: api('Search the knowledge base', { parameters: [...pagination, parameter('category')], output: ref('Page') }),
      post: api('Create an article (staff)', { status: 201, body: object(articleFields, ['title', 'category', 'body']), output: ref('Article') }),
    },
    '/articles/{id}': {
      get: api('Read an article', { parameters: ids, output: ref('Article') }),
      patch: api('Edit or publish an article (staff)', { parameters: ids, body: object(articleFields), output: ref('Article') }),
      delete: api('Delete an article (staff)', { status: 204, parameters: ids }),
    },
    '/assignees': { get: api('List eligible assignees (staff)') },
    '/users': {
      get: api('Search users (admin)', { parameters: pagination, output: ref('Page') }),
      post: api('Create a user (admin)', { status: 201, body: object(userFields, ['name', 'email', 'password', 'role']), output: ref('User') }),
    },
    '/users/{id}': { patch: api('Update or reset a user (admin)', { parameters: ids, body: object({ name: field(), role: field(), active: field('boolean'), password: field() }), output: ref('User') }) },
    '/settings': {
      get: api('Get workspace and SLA settings', { output: settings }),
      patch: api('Update workspace and SLA settings (admin)', { body: settings, output: settings }),
    },
    '/audit': { get: api('Search audit history (admin)', { parameters: [...pagination, parameter('ticketOnly')], output: ref('Page') }) },
  },
};
