export interface QueryDb {
  execute(stmt: any): Promise<{ rows: any[] }>;
}
