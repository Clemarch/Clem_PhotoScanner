import torch, pickle, os
from staged import *
d=pickle.load(open('cap.pkl','rb')); Cp=d['CAP']; x=torch.cat([Cp[0]['x'],Cp[8]['x']],0); y=Cp[0]['y']; Rt=y.shape[0]
ref=core(x,y,torch.zeros(x.shape[1],dtype=torch.bool)); o=staged2(x,y); print('torch staged2 diff',(o-ref).abs().max().item())
r=torch.export.Dim('r',min=1,max=4096); rt=torch.export.Dim('rt',min=2,max=8000); c=torch.export.Dim('c',min=1,max=512)
im=torch.nanmean(x[:Rt],0,keepdim=True); st=Embed()(x[:64],im); ctxT=Embed()(x[:Rt],im)[:,K:].transpose(0,1).contiguous()
for i in range(4):
    H=Induce(i)(ctxT[:16])
    torch.onnx.export(Induce(i).eval(),(ctxT[:16],),f'staged_onnx/induce{i}.onnx',dynamo=True,dynamic_shapes={'ctxT':{0:c,1:rt}},opset_version=18)
    Hf=Induce(i)(ctxT)
    torch.onnx.export(LayerH(i,i==3).eval(),(st,Hf),f'staged_onnx/layerh{i}.onnx',dynamo=True,dynamic_shapes={'st':{0:r},'H':None},opset_version=18)
print('exported')
