# Kumo découpé en étapes, avec un nombre de COLONNES LIBRE (jalon 9, point 86) : plus besoin de refabriquer les
# fichiers quand on ajoute des mesures. Puis vérification à plusieurs largeurs contre le calcul d'origine.
import torch, pickle, os, sys, numpy as np
from staged import *
from embedg import EmbedG, group_index
OUT=sys.argv[1] if len(sys.argv)>1 else 'dyn_onnx'; os.makedirs(OUT,exist_ok=True)
d=pickle.load(open('cap.pkl','rb')); Cp=d['CAP']; x=torch.cat([Cp[0]['x'],Cp[8]['x']],0); y=Cp[0]['y']; Rt=y.shape[0]
r=torch.export.Dim('r',min=1,max=4096); rt=torch.export.Dim('rt',min=2,max=8000); R=torch.export.Dim('R',min=4,max=12000)
c=torch.export.Dim('c',min=2,max=1024); t=torch.export.Dim('t',min=6,max=1028)
im=torch.nanmean(x[:Rt],0,keepdim=True)
def ex(mod,args,dyn,name):
    torch.onnx.export(mod.eval(),args,f'{OUT}/{name}.onnx',dynamo=True,dynamic_shapes=dyn,opset_version=18,external_data=False)
    print(name, os.path.getsize(f'{OUT}/{name}.onnx')//1024,'KB',flush=True)
im0=torch.where(im.isnan(),torch.zeros_like(im),im); miss=x.isnan(); xi=torch.where(miss,im0,x); gi=torch.tensor(group_index(x.shape[1]))
xg=xi[:64][:,gi].contiguous(); mg=miss[:64][:,gi].float().contiguous()
st=EmbedG()(xg,mg)
ex(EmbedG(),(xg,mg),{'xg':{0:r,1:c},'mg':{0:r,1:c}},'embed')
ex(AddY(),(st,y[:64]),{'st':{0:r,1:c+K},'y':{0:r}},'addy')
ctxT=EmbedG()(xi[:Rt][:,gi],miss[:Rt][:,gi].float())[:,K:].transpose(0,1).contiguous()
for i in range(4):
    ex(Induce(i),(ctxT[:16],),{'ctxT':{0:c,1:rt}},f'induce{i}')
    Hf=Induce(i)(ctxT)
    ex(LayerH(i,i==3),(st,Hf),{'st':{0:r,1:c+K},'H':{0:c}},f'layerh{i}')
rows=torch.randn(len(x),K*D)
ex(Head(),(rows,y),{'rows':{0:R},'y':{0:rt}},'head')
