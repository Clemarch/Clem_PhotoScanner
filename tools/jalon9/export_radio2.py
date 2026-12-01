# C-RADIO, 2e version (jalon 9, point 86) : image à sa forme (carré de 336 où l'image entre sans être déformée, bandes
# grises autour ; une taille libre n'est pas exportable : la position des zones est calculée pour une taille fixe), et trois sorties au lieu
# d'une : l'empreinte dans l'espace du grand SigLIP 2 (comme avant), le résumé « DINOv2 » propre à C-RADIO (structure,
# pose, détails fins) et les zones de l'image (une valeur de 768 par carré de 16 pixels), pour regarder chaque visage.
import sys, torch, time, os
sys.path.insert(0,'.')
from transformers import AutoModel
import radio_pkg.adaptor_mlp as am
m=AutoModel.from_pretrained('C-RADIOv3-B',trust_remote_code=True).eval()
ad=torch.load('adaptors.pt')
head=am.create_mlp_from_state('v2',ad['head']).eval(); head.load_state_dict(ad['head'])
class Eye(torch.nn.Module):
    def __init__(s): super().__init__(); s.m=m; s.h=head
    def forward(s,pixels):                         # pixels [1,3,H,W] en 0..1
        summ,spat=s.m(pixels)
        sig=s.h(summ[:,768:1536]); sig=sig/sig.norm(dim=-1,keepdim=True)
        dino=summ[:,1536:2304]
        return sig, dino, spat                     # [1,1152], [1,768], [1,N,768]
eye=Eye().eval()
S=int(sys.argv[1]) if len(sys.argv)>1 else 336
x=torch.rand(1,3,S,S)
t=time.time()
torch.onnx.export(eye,(x,),f'radio2_{S}.onnx',dynamo=True,opset_version=18,external_data=False,
                  input_names=['pixels'],output_names=['siglip','dino','zones'])
print('export',os.path.getsize(f'radio2_{S}.onnx')//1e6,'Mo',f'{time.time()-t:.0f}s',flush=True)
import numpy as np, onnxruntime as ort
s=ort.InferenceSession(f'radio2_{S}.onnx',providers=['CPUExecutionProvider'])
for shp in [(S,S)]:
    xx=torch.rand(1,3,*shp)
    with torch.no_grad(): ref=eye(xx)
    o=s.run(None,{'pixels':xx.numpy()})
    print(shp,[float(np.abs(a-b.numpy()).max()) for a,b in zip(o,ref)],[a.shape for a in o],flush=True)
