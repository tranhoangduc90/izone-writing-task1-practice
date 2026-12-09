// Bộ nối PostgreSQL chuẩn: chỉ transaction trong DB riêng, không chạy migration.
// PGlite vẫn dùng ở local; cùng hợp đồng query/transaction cho kho web hiện có.
import pg from 'pg';
export function createReading67Postgres({connectionString,max=4,readOnly=false,timeoutMs=5000}){
 const pool=new pg.Pool({connectionString,max,connectionTimeoutMillis:timeoutMs,statement_timeout:timeoutMs,...(readOnly?{options:'-c default_transaction_read_only=on'}:{})});
 return {
  query:(sql,values)=>pool.query(sql,values),
  async transaction(fn){const client=await pool.connect();try{await client.query('BEGIN');const result=await fn({query:(sql,values)=>client.query(sql,values)});await client.query('COMMIT');return result;}catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}},
  close:()=>pool.end()
 };
}
