import hashlib, json, os, unittest, sys
from pathlib import Path
from unittest.mock import patch
import importlib.util
spec=importlib.util.spec_from_file_location('reader',Path(__file__).resolve().parents[1]/'scripts'/'reading67-alerts.py')
r=importlib.util.module_from_spec(spec)
spec.loader.exec_module(r)
row=['3d5d6e28-78d3-495a-a81c-00a0c3ec667a','waiting-1',next(iter(r.LESSONS)),1798698600000,1798723800000]

class QueueTest(unittest.TestCase):
 def test_no_untrusted_fields(self):
  for i in range(3):
   wrong=row.copy();wrong[i]="foreign' answer"
   with self.assertRaises((ValueError,KeyError)):r.message(wrong)
  for event in ['late-claim','late-update','document','technical','transfer-2','missing','waiting-1']:
   text=r.message([row[0],event,*row[2:]])
   self.assertIn('Green Roofs',text);self.assertNotIn(row[0],text)
 def test_lost_ack(self):
  calls=[]
  def fake(sql):
   calls.append(sql)
   return [1] if len(calls)==1 else []
  def drop(text):raise TimeoutError()
  self.assertFalse(r.dispatch(row,fake,drop))
  self.assertIn("status='unknown'",calls[-1])
  self.assertFalse(r.dispatch(row,fake,lambda _:self.fail('duplicate')))
 def test_private_only(self):
  env={'TELEGRAM_CHAT_ID':'123','TELEGRAM_BOT_TOKEN':'123:fixture','READING_RECEIVER_SHA256':hashlib.sha256(b'123').hexdigest()}
  with patch.dict(os.environ,env,clear=True),patch.object(r.http.client,'HTTPSConnection') as client:
   resp=client.return_value.getresponse.return_value
   resp.status=200
   def pack(result):return json.dumps({'ok':True,'result':result}).encode()
   chat={'type':'private','id':123}
   for wrong in [dict(chat,type='group'),dict(chat,id=124)]:
    resp.read.return_value=pack(wrong)
    with self.assertRaises(ValueError):r.telegram()
   resp.read.side_effect=[pack(chat),pack({'message_id':555,'chat':chat})]
   send=r.telegram()
   calls=[]
   self.assertTrue(r.dispatch(row,lambda sql:calls.append(sql) or [1],send))
   self.assertIn("receipt='555'",calls[-1])
   self.assertEqual(client.return_value.request.call_count,4)
   os.environ['TELEGRAM_CHAT_ID']='345'
   with self.assertRaises(ValueError):r.telegram()
   self.assertEqual(client.return_value.request.call_count,4)
if __name__=='__main__':unittest.main()
