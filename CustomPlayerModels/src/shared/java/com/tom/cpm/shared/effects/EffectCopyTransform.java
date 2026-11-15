package com.tom.cpm.shared.effects;

import java.io.IOException;
import java.util.function.Consumer;
import java.util.function.IntFunction;

import com.tom.cpm.shared.definition.ModelDefinition;
import com.tom.cpm.shared.editor.CopyTransformEffect;
import com.tom.cpm.shared.editor.elements.ModelElement;
import com.tom.cpm.shared.io.IOHelper;
import com.tom.cpm.shared.model.CopyTransform;
import com.tom.cpm.shared.model.RenderedCube;

public class EffectCopyTransform implements IRenderEffect {
	private int from, to;
	private short copy;
	private float multiply;
	/** CPM+ (plugin build only): every copy-transform effect read from a model file (the .cpmmodel viewer) */
	public static Consumer<EffectCopyTransform> readHook;

	public EffectCopyTransform() {
	}

	public EffectCopyTransform(int from, int to, short copy, float multiply) {
		this.from = from;
		this.to = to;
		this.copy = copy;
		this.multiply = multiply;
	}

	@Override
	public void load(IOHelper in) throws IOException {
		from = in.readVarInt();
		to = in.readVarInt();
		copy = (short) in.readVarInt();
		if ((copy & (1 << 14)) != 0) {
			multiply = in.readFloat();
		} else {
			multiply = 1f;
		}
		if(readHook != null)readHook.accept(this);
	}

	/** CPM+ : the editor's copy transform of this effect (ids = the model's element ids); false when a part is missing */
	public boolean toEditor(IntFunction<ModelElement> byId) {
		ModelElement f = byId.apply(from), t = byId.apply(to);
		if(f == null || t == null)return false;
		CopyTransformEffect e = new CopyTransformEffect(t);
		e.from = f;
		e.copyPX = (copy & (1 << 0)) != 0;
		e.copyPY = (copy & (1 << 1)) != 0;
		e.copyPZ = (copy & (1 << 2)) != 0;
		e.copyRX = (copy & (1 << 3)) != 0;
		e.copyRY = (copy & (1 << 4)) != 0;
		e.copyRZ = (copy & (1 << 5)) != 0;
		e.copySX = (copy & (1 << 6)) != 0;
		e.copySY = (copy & (1 << 7)) != 0;
		e.copySZ = (copy & (1 << 8)) != 0;
		e.copyVis = (copy & (1 << 9)) != 0;
		e.copyColor = (copy & (1 << 10)) != 0;
		e.additive = (copy & (1 << 11)) != 0;
		e.multiply = multiply;
		t.copyTransform = e;
		return true;
	}

	@Override
	public void write(IOHelper out) throws IOException {
		out.writeVarInt(from);
		out.writeVarInt(to);
		out.writeVarInt(copy);
		if (Math.abs(multiply - 1f) > 0.01f)
			out.writeFloat(multiply);
	}

	@Override
	public void apply(ModelDefinition def) {
		RenderedCube from = def.getElementById(this.from);
		RenderedCube to = def.getElementById(this.to);
		if(from != null && to != null) {
			def.getAnimations().addCopy(new CopyTransform(from, to, copy, multiply));
		}
	}

	@Override
	public RenderEffects getEffect() {
		return RenderEffects.COPY_TRANSFORM;
	}

}
