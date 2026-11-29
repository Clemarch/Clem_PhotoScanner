import sys, torch, time, os
sys.path.insert(0,'.')
from transformers import AutoModel
import radio_pkg.adaptor_mlp as am
m=AutoModel.from_pretrained('C-RADIOv3-B',trust_remote_code=True).eval()
ad=torch.load('adaptors.pt'); 
chk_head={k:v for k,v in ad['head'].items()}
head=am.create_mlp_from_state('v2',chk_head).eval(); head.load_state_dict(chk_head)
class Eye(torch.nn.Module):
    def __init__(s): super().__init__(); s.m=m; s.h=head
    def forward(s,pixels):                         # pixels [1,3,H,W] en 0..1
        summ,spat=s.m(pixels)
        sig=s.h(summ[:,768:1536]); sig=sig/sig.norm(dim=-1,keepdim=True)
        return summ, sig, spat.mean(1)             # résumé, empreinte SigLIP2, moyenne des zones
eye=Eye().eval()
S=int(sys.argv[1]); x=torch.rand(1,3,S,S)
H=torch.export.Dim('H',min=128,max=1024); W=torch.export.Dim('W',min=128,max=1024)
t=time.time()
torch.onnx.export(eye,(x,),f'radio_b_{S}.onnx',dynamo=True,opset_version=18,external_data=False)
print('export',S,os.path.getsize(f'radio_b_{S}.onnx')//1e6,'Mo')
