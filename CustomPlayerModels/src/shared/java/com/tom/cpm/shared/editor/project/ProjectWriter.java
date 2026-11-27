package com.tom.cpm.shared.editor.project;

import static com.tom.cpm.shared.MinecraftObjectHolder.gson;

import java.io.IOException;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Map.Entry;
import java.util.function.Supplier;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;

import com.tom.cpl.util.ThrowingBiConsumer;
import com.tom.cpl.util.ThrowingRunnable;

public interface ProjectWriter {
	<T> T queueSave(String path, Supplier<T> creator, ThrowingBiConsumer<T, OutputStream, IOException> save);

	default JsonMap getJson(String path) {
		return queueSave(path, JsonMapImpl::new, (data, out) -> {
			try(OutputStreamWriter os = new OutputStreamWriter(out)) {
				gson.toJson(data.asMap(), os);
			}
		});
	}

	/**
	 * CPM+ (beta42, plugin build): an output that takes the whole text of a JSON file at once (the web project file
	 * turns it into bytes with the browser's encoder). false = it can't: write it as bytes.
	 */
	public interface TextSink {
		boolean writeText(String text) throws IOException;
	}

	void clearFolder(String path);
	void delete(String string);

	<T> void putFile(String path, T val, ThrowingBiConsumer<T, OutputStream, IOException> save);
	void flush() throws IOException;

	public static class Impl implements ProjectWriter {
		private final ProjectFile project;
		private Map<String, Data<?>> files = new HashMap<>();
		private List<ThrowingRunnable<IOException>> saveActions = new ArrayList<>();

		public Impl(ProjectFile project) {
			this.project = project;
		}

		/** CPM+ (load A5, plugin build only): project JSON without indentation (the game's Gson reads both) */
		private static final Gson COMPACT_GSON = new GsonBuilder().enableComplexMapKeySerialization().create();

		@Override
		public JsonMap getJson(String path) {
			return queueSave(path, JsonMapImpl::new, (data, out) -> {
				// CPM+ (beta42): the same text, handed over whole (no char-by-char copy into a Java byte[])
				if(out instanceof TextSink) {
					String text = COMPACT_GSON.toJson(data.asMap());
					if(((TextSink) out).writeText(text))return;
					try(OutputStreamWriter os = new OutputStreamWriter(out)) {
						os.write(text);
					}
					return;
				}
				try(OutputStreamWriter os = new OutputStreamWriter(out)) {
					COMPACT_GSON.toJson(data.asMap(), os);
				}
			});
		}

		@SuppressWarnings("unchecked")
		@Override
		public <T> T queueSave(String path, Supplier<T> creator,
				ThrowingBiConsumer<T, OutputStream, IOException> save) {
			return (T) files.computeIfAbsent(path, k -> new Data<>(creator.get(), save)).get();
		}

		@Override
		public <T> void putFile(String path, T val, ThrowingBiConsumer<T, OutputStream, IOException> save) {
			files.put(path, new Data<>(val, save));
		}

		@Override
		public void flush() throws IOException {
			for (ThrowingRunnable<IOException> a : saveActions) {
				a.run();
			}
			for(Entry<String, Data<?>> e : files.entrySet()) {
				try (OutputStream os = project.setAsStream(e.getKey())){
					e.getValue().save(os);
				}
			}
		}

		private static class Data<T> {
			private final T value;
			private final ThrowingBiConsumer<T, OutputStream, IOException> save;

			public Data(T value, ThrowingBiConsumer<T, OutputStream, IOException> save) {
				this.value = value;
				this.save = save;
			}

			public void save(OutputStream os) throws IOException {
				save.accept(value, os);
			}

			public T get() {
				return value;
			}
		}

		@Override
		public void clearFolder(String path) {
			saveActions.add(() -> project.clearFolder(path));
		}

		@Override
		public void delete(String path) {
			saveActions.add(() -> project.delete(path));
		}
	}
}
